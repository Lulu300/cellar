import type { Tx } from '#lib/server/db/connection.js';
import { db } from '#lib/server/db/index.js';
import type { Wish } from '#lib/server/db/schema.js';
import {
    dropUnusedImages,
    imageUrlsForIds,
    removeImageFiles
} from '#lib/server/features/images/service.js';
import { ConflictError, NotFoundError } from '#lib/server/http/errors.js';
import type { WishChanges, WishInput } from '#lib/shared/schemas/wish.js';
import {
    countWishes,
    deleteWish,
    getWish,
    insertWish,
    listWishedWineDetails,
    listWishRows,
    updateWish,
    wishedWines,
    wishOfWine
} from './repository';

type WishedWineRow = ReturnType<typeof listWishedWineDetails>[number];

/** The wine of a wish as the wishlist shows it, with its bottles in the cellar. */
function wishedWine(wine: WishedWineRow, imageUrls: Map<string, string>) {
    return {
        id: wine.id,
        name: wine.name,
        producer: wine.producer,
        color: wine.color,
        type: wine.type,
        appellation: wine.appellation,
        region: wine.region,
        country: wine.country,
        imageUrl: (wine.imageId && imageUrls.get(wine.imageId)) || null,
        inCellar: wine.inCellar
    };
}

/** Enriches wish rows with only the referenced wines and image URLs. */
function enrichWishes(rows: Wish[]) {
    if (rows.length === 0) return [];
    const definitionIds = [
        ...new Set(rows.map((wish) => wish.definitionId).filter((id): id is string => Boolean(id)))
    ];
    const wineDetails = listWishedWineDetails(definitionIds);
    const wines = new Map(wineDetails.map((wine) => [wine.id, wine]));
    const imageUrls = imageUrlsForIds([
        ...rows.map((wish) => wish.imageId),
        ...wineDetails.map((wine) => wine.imageId)
    ]);
    return rows.map((wish) => {
        const wine = wish.definitionId ? wines.get(wish.definitionId) : undefined;
        return {
            id: wish.id,
            text: wish.text,
            imageId: wish.imageId,
            imageUrl: (wish.imageId && imageUrls.get(wish.imageId)) || null,
            quantity: wish.quantity,
            note: wish.note,
            wine: wine ? wishedWine(wine, imageUrls) : null,
            createdAt: wish.createdAt,
            updatedAt: wish.updatedAt
        };
    });
}

/** The wishes, the newest first, each with its photo or its wine. */
export function listWishes() {
    return enrichWishes(listWishRows());
}

const wishNotFound = () => new NotFoundError('Wish not found');

/** The wish as the wishlist lists it. */
function listedWish(id: string) {
    const wish = getWish(id);
    if (!wish) throw wishNotFound();
    return enrichWishes([wish])[0];
}

/** Refuses a second wish for a wine: a wine is on the wishlist once. */
function assertNotWished({ definitionId }: Partial<WishInput>, tx: Tx, wishId?: string) {
    if (!definitionId) return;
    const wish = wishOfWine(definitionId, tx);
    if (wish && wish.id !== wishId) {
        throw new ConflictError('duplicate_wish', 'This wine is already on the wishlist', {
            wishId: wish.id
        });
    }
}

/**
 * Runs `write`, which returns the photo that the wish no longer has, then deletes that photo unless
 * a wine or another wish uses it, as the wine that a text wish became does.
 */
async function writeWish(write: (tx: Tx) => string | null): Promise<void> {
    const dropped = db.transaction((tx) => {
        const formerImageId = write(tx);
        return formerImageId ? dropUnusedImages([formerImageId], tx) : [];
    });
    await removeImageFiles(dropped);
}

/** Adds a wish: a wine, at most once, or a text with a photo if wanted. */
export function createWish(input: WishInput) {
    const wish = db.transaction((tx) => {
        assertNotWished(input, tx);
        return insertWish(input, tx);
    });
    return listedWish(wish.id);
}

/**
 * Replaces every field of the wish. A text wish whose wine was created takes `definitionId` in
 * place of its text and photo, which the wine took as its main photo: a photo that nothing uses
 * any more is deleted.
 */
export async function replaceWish(id: string, input: WishInput) {
    await writeWish((tx) => {
        const former = getWish(id, tx);
        if (!former) throw wishNotFound();
        assertNotWished(input, tx, id);
        updateWish(id, input, tx);
        return former.imageId === input.imageId ? null : former.imageId;
    });
    return listedWish(id);
}

/**
 * Changes only the fields given. Its wine takes the place of its text and photo, as in replaceWish.
 * A text or a photo for a wish that has its wine is refused (wish_has_wine): it comes from a page
 * loaded before.
 */
export async function changeWish(id: string, changes: WishChanges) {
    await writeWish((tx) => {
        const former = getWish(id, tx);
        if (!former) throw wishNotFound();
        if (former.definitionId && (changes.text !== undefined || changes.imageId !== undefined)) {
            throw new ConflictError(
                'wish_has_wine',
                'This wish is for a wine of the cellar: it takes no text or photo',
                { definitionId: former.definitionId }
            );
        }
        assertNotWished(changes, tx, id);
        const wish = updateWish(
            id,
            changes.definitionId ? { ...changes, text: null, imageId: null } : changes,
            tx
        );
        return former.imageId === wish?.imageId ? null : former.imageId;
    });
    return listedWish(id);
}

/** Removes the wish from the wishlist, with its photo unless a wine uses it. */
export async function removeWish(id: string): Promise<void> {
    await writeWish((tx) => {
        const deleted = deleteWish(id, tx);
        if (!deleted) throw wishNotFound();
        return deleted.imageId;
    });
}

/**
 * What the menu and the wine pages need on every page: how many wishes there are, and the wish
 * of each wine on the wishlist, by the id of the wine.
 */
export function wishlistSummary() {
    return {
        wishCount: countWishes(),
        wishedWines: Object.fromEntries(
            wishedWines().map(({ definitionId, wishId }) => [definitionId, wishId])
        ) as Record<string, string>
    };
}
