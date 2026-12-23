import { invalidate } from '$app/navigation';
import { ApiError, errorMessage, request } from '#lib/api/client.js';
import type { ImageUploads } from '#lib/components/forms/image-uploads.js';
import { confirm } from '#lib/components/layout/confirm.svelte.js';
import { m } from '#lib/paraglide/messages.js';
import { WISHLIST } from '#lib/shared/dependencies.js';
import { matchesEveryWord } from '#lib/shared/names.js';
import type { Jsonified, WishDTO } from '#lib/shared/dto.js';
import type { WishInput } from '#lib/shared/schemas/wish.js';
import { toasts } from '#lib/stores/toast.svelte.js';

/** A wish as the page data and the API give it, but its dates: Date objects in one, strings in the other. */
export type Wish = Omit<Jsonified<WishDTO>, 'createdAt' | 'updatedAt'>;

/** The fields of a wish as the API takes them: those left out are empty. */
export type WishFields = Partial<WishInput>;

/** The most wines that the name of a new wish suggests. */
const MAX_SUGGESTIONS = 5;

/**
 * The wines of the cellar whose name and producer hold every word typed, capitals and accents
 * aside.
 */
export function wishSuggestions<W extends { name: string; producer: string | null }>(
    wines: W[],
    text: string
): W[] {
    if (!text.trim()) return [];
    const matches = matchesEveryWord(text);
    return wines.filter((wine) => matches([wine.name, wine.producer])).slice(0, MAX_SUGGESTIONS);
}

/** Adds a wish; throws the ApiError of a refusal. */
const addWish = (wish: WishFields) => request<Wish>('/api/wishes', { method: 'POST', json: wish });

/** Replaces every field of a wish; throws the ApiError of a refusal. */
export const replaceWish = (id: string, wish: WishFields) =>
    request<Wish>(`/api/wishes/${encodeURIComponent(id)}`, { method: 'PUT', json: wish });

/**
 * Makes a text wish a wish for its wine, once created, with the quantity and note that the wish has
 * by then: it may have been changed since the form of the wine was opened. A wish removed since is
 * refused by the server. Throws the ApiError of a refusal.
 */
export async function giveWine(id: string, definitionId: string): Promise<void> {
    const wish = (await request<Wish[]>('/api/wishes')).find((listed) => listed.id === id);
    await replaceWish(id, { definitionId, quantity: wish?.quantity, note: wish?.note });
}

/**
 * Saves a wish with its photo, then reloads the wishlist and the menu: a new photo (`file`) is
 * uploaded first, then `save` sends the wish with the id of its photo. A photo uploaded for a save
 * that failed, or that the wish did not take, is deleted when the form closes (ImageUploads). Returns
 * the wish saved, or null after a refusal, told as tellRefusal does. Null too, with nothing sent,
 * when the form closed during the upload.
 */
export async function saveWithPhoto(
    uploads: ImageUploads,
    { file, imageId }: { file: File | null; imageId: string },
    save: (imageId: string | null) => Promise<Wish>,
    onRefused?: (error: string) => void
): Promise<Wish | null> {
    uploads.startSave();
    try {
        const photoId = file ? (await uploads.upload(file)).imageId : imageId || null;
        if (uploads.closed) return null;
        const wish = await save(photoId);
        uploads.saved(wish.imageId);
        await invalidate(WISHLIST);
        return wish;
    } catch (error) {
        await tellRefusal(error, onRefused);
        return null;
    } finally {
        await uploads.endSave();
    }
}

/** What the form that adds a wish holds: a wine of the cellar chosen, or a name with its photo. */
export interface NewWish {
    wine: { id: string } | null;
    text: string;
    file: File | null;
    imageId: string;
    note: string;
    quantity: number | null;
}

/**
 * Adds the wish of the add form whole, its note and quantity with it, in one request after the
 * upload of its photo, as saveWithPhoto does. A wish for a wine of the cellar shows the photos of
 * that wine: a photo chosen for a name is left out.
 */
export function addWholeWish(
    uploads: ImageUploads,
    { wine, text, file, imageId, note, quantity }: NewWish
): Promise<Wish | null> {
    const fields = { quantity: quantity ?? null, note };
    return saveWithPhoto(
        uploads,
        wine ? { file: null, imageId: '' } : { file, imageId },
        (photoId) =>
            addWish(
                wine ? { ...fields, definitionId: wine.id } : { ...fields, text, imageId: photoId }
            )
    );
}

/**
 * Tells why a wish was not added, changed or removed: in a toast, unless `tell` is given. When the
 * list was changed elsewhere, the wine already on it or the wish gone, it is loaded again, to show
 * it as it is.
 */
async function tellRefusal(
    error: unknown,
    tell: (error: string) => void = (error) => toasts.add(error)
): Promise<void> {
    tell(errorMessage(error));
    if (error instanceof ApiError && (error.status === 409 || error.status === 404)) {
        await invalidate(WISHLIST);
    }
}

/**
 * Removes a wish, then reloads the wishlist and the menu, saying so in a toast; a refusal is said
 * in a toast too. Returns whether it was removed.
 */
export async function removeWish(id: string): Promise<boolean> {
    try {
        await request(`/api/wishes/${encodeURIComponent(id)}`, { method: 'DELETE' });
    } catch (error) {
        await tellRefusal(error);
        return false;
    }
    toasts.add(m['wishlist.removed'](), 'success');
    await invalidate(WISHLIST);
    return true;
}

/**
 * Puts a wine on the wishlist, or takes off its wish (`wishId`), then reloads the wishlist and
 * the menu; a toast says which, or the refusal.
 */
export async function toggleWish(wineId: string, wishId: string | undefined): Promise<void> {
    try {
        if (wishId) {
            await removeWish(wishId);
        } else {
            await addWish({ definitionId: wineId });
            toasts.add(m['wishlist.added'](), 'success');
            await invalidate(WISHLIST);
        }
    } catch (error) {
        await tellRefusal(error);
    }
}

/** Whether a save of the bottle dialog adds bottles: a new bottle or a copy, never an edit. */
export const addsBottles = (editing: boolean, duplicate: boolean) => !editing || duplicate;

/**
 * Offers to remove from the wishlist each of these wines that is on it, once bottles of them were
 * added: nothing leaves the list without the user's choice. `wishedWines` gives the wish of each
 * wine on the list, as the root layout loads it.
 */
export async function offerToRemoveBought(
    definitionIds: Iterable<string>,
    wishedWines: Record<string, string>
): Promise<void> {
    for (const definitionId of new Set(definitionIds)) {
        const wishId = wishedWines[definitionId];
        if (!wishId) continue;
        const remove = await confirm({
            message: m['wishlist.remove_bought'](),
            confirmLabel: m['wishlist.remove'](),
            cancelLabel: m['wishlist.keep']()
        });
        if (remove) await removeWish(wishId);
    }
}
