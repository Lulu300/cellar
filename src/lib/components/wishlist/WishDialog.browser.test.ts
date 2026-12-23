import { describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { WISHLIST } from '#lib/shared/dependencies.js';
import { chooseFiles } from '../../../test/browser/files';
import { removeShown, show, toast } from '../../../test/browser/render.svelte';
import { answerRequests, apiRefusal } from '../../../test/browser/requests';
import { navigation } from '../../../test/browser/sveltekit.svelte';
import WishDialog from './WishDialog.svelte';
import type { Wish } from './wishes.js';

const dialog = page.getByRole('dialog', { name: 'Edit the wish' });
const name = dialog.getByRole('textbox', { name: 'Wine name *' });
const note = dialog.getByRole('textbox', { name: 'Notes' });
const quantity = dialog.getByRole('spinbutton', { name: 'Planned quantity' });
const photo = dialog.getByRole('img', { name: 'Wine preview' });
const save = dialog.getByRole('button', { name: 'Save' });

const noted: Wish = {
    id: 'wish/1',
    text: 'Clos du Test',
    wine: null,
    note: 'Seen at the fair',
    quantity: 2,
    imageId: 'label',
    imageUrl: '/uploads/wines/label.jpg'
} as Wish;
const ofWine = {
    ...noted,
    text: null,
    imageId: null,
    imageUrl: null,
    wine: { id: 'clos', name: 'Clos du Test' }
} as Wish;

const showDialog = (wish: Wish) => show(WishDialog, { wish, onClose: vi.fn() });
const saved = (imageId: string | null = null) => Response.json({ id: 'wish/1', imageId });
const uploaded = () => Response.json({ imageId: 'new', url: '/uploads/new.jpg' }, { status: 201 });

async function choosePhoto() {
    const canvas = new OffscreenCanvas(1, 1);
    // Without a context, it has no image to give
    canvas.getContext('2d');
    const file = new File([await canvas.convertToBlob()], 'new.png', { type: 'image/png' });
    await chooseFiles(dialog.getByRole('button', { name: 'Choose a file' }), file);
    await page.getByRole('button', { name: 'Use this photo' }).click();
}

describe('WishDialog', () => {
    it('saves what was changed, reloads the wishlist, then closes', async () => {
        const { onClose } = await showDialog(noted);
        const pending = Promise.withResolvers<Response>();
        const sent = answerRequests(pending.promise);

        await expect.element(name).toHaveValue('Clos du Test');
        await expect.element(photo).toBeVisible();
        await name.fill('Clos du Test 2020');
        await note.fill('Seen again');
        await quantity.fill('');
        await save.click();
        await expect.element(dialog.getByRole('button', { name: 'Saving…' })).toBeDisabled();
        expect(onClose).not.toHaveBeenCalled();
        pending.resolve(saved());

        await expect.poll(() => onClose).toHaveBeenCalledOnce();
        expect(navigation.invalidate).toHaveBeenCalledExactlyOnceWith(WISHLIST);
        expect(sent).toEqual([
            {
                method: 'PATCH',
                url: '/api/wishes/wish%2F1',
                body: { text: 'Clos du Test 2020', note: 'Seen again', quantity: null }
            }
        ]);
    });

    // BUG-63: the quantity changed on another device came back.
    it('sends no field that was not changed', async () => {
        const { onClose } = await showDialog(noted);
        const sent = answerRequests(saved());

        await note.fill('Seen again');
        await save.click();

        await expect.poll(() => onClose).toHaveBeenCalledOnce();
        expect(sent[0].body).toEqual({ note: 'Seen again' });
    });

    it('sends again a field put back after a save whose answer was lost', async () => {
        const { onClose } = await showDialog(noted);
        const sent = answerRequests('lost', saved());

        await note.fill('Seen again');
        await save.click();
        await expect.element(toast(/server could not be reached/)).toBeVisible();
        await note.fill('Seen at the fair');
        await save.click();

        await expect.poll(() => onClose).toHaveBeenCalledOnce();
        expect(sent[1].body).toEqual({ note: 'Seen at the fair' });
    });

    it('sends no field put back after a save that the server refused', async () => {
        const { onClose } = await showDialog(noted);
        const sent = answerRequests(apiRefusal(404, 'not_found'), saved());

        await note.fill('Seen again');
        await quantity.fill('6');
        await save.click();
        await expect.element(toast(/This item no longer exists/)).toBeVisible();
        await quantity.fill('2');
        await save.click();

        await expect.poll(() => onClose).toHaveBeenCalledOnce();
        expect(sent[1].body).toEqual({ note: 'Seen again' });
    });

    it('shows the wine that the wish has got since when the server refuses its name', async () => {
        const props = await showDialog(noted);
        const sent = answerRequests(
            apiRefusal(409, 'wish_has_wine', { definitionId: 'clos' }),
            saved()
        );
        navigation.invalidate.mockImplementation(async () => void (props.wish = ofWine));

        await name.fill('Clos du Test 2020');
        await quantity.fill('6');
        await save.click();
        await expect.element(toast(/has got its wine in the meantime/)).toBeVisible();
        await expect.element(name).not.toBeInTheDocument();
        await save.click();

        await expect.poll(() => props.onClose).toHaveBeenCalledOnce();
        expect(sent[1].body).toEqual({ quantity: 6 });
    });

    it('changes only the note and the quantity of a wish for a wine of the cellar', async () => {
        const { onClose } = await showDialog(ofWine);
        const sent = answerRequests(saved());

        await expect.element(dialog.getByText('Clos du Test')).toBeVisible();
        await expect.element(name).not.toBeInTheDocument();
        await quantity.fill('6');
        await save.click();

        await expect.poll(() => onClose).toHaveBeenCalledOnce();
        expect(sent[0].body).toEqual({ quantity: 6 });
    });

    // BUG-62: the edit made it a wish for a name again.
    it('saves a wish that became a wish for its wine as one, with the note and quantity typed', async () => {
        const props = await showDialog(noted);
        const sent = answerRequests(saved());

        await choosePhoto();
        await name.fill('Clos du Test 2020');
        await note.fill('Seen again');
        await quantity.fill('6');
        props.wish = { ...ofWine, wine: { ...ofWine.wine!, name: 'Clos created' } };
        await expect.element(dialog.getByText('Clos created')).toBeVisible();
        await expect.element(name).not.toBeInTheDocument();
        await expect.element(note).toHaveValue('Seen again');
        await save.click();

        await expect.poll(() => props.onClose).toHaveBeenCalledOnce();
        expect(sent).toEqual([
            {
                method: 'PATCH',
                url: '/api/wishes/wish%2F1',
                body: { note: 'Seen again', quantity: 6 }
            }
        ]);
    });

    it('keeps what was typed when the server refuses it or cannot be reached, to try again', async () => {
        const { onClose } = await showDialog(noted);
        answerRequests(apiRefusal(404, 'not_found'), 'lost', saved());

        await note.fill('Seen again');
        await save.click();
        await expect.element(toast(/This item no longer exists/)).toBeVisible();
        // BUG-62: the list still showed the wish removed elsewhere.
        await expect.poll(() => navigation.invalidate).toHaveBeenCalledExactlyOnceWith(WISHLIST);
        await save.click();
        await expect.element(toast(/server could not be reached/)).toBeVisible();
        await expect.element(note).toHaveValue('Seen again');
        expect(onClose).not.toHaveBeenCalled();
        expect(navigation.invalidate).toHaveBeenCalledOnce();
        await save.click();

        await expect.poll(() => onClose).toHaveBeenCalledOnce();
    });

    it('sends nothing without a name, nor for a quantity out of bounds', async () => {
        await showDialog(noted);
        const sent = answerRequests();

        await name.fill('');
        await save.click();
        await expect.element(name).toHaveFocus();
        await name.fill('Clos du Test');
        await quantity.fill('0');
        await save.click();

        await expect.element(quantity).toHaveFocus();
        await expect.element(save).toBeEnabled();
        expect(sent).toEqual([]);
    });

    it('uploads a new photo first, and saves the wish with it', async () => {
        const { onClose } = await showDialog(noted);
        const sent = answerRequests(uploaded(), saved('new'));

        await choosePhoto();
        await save.click();

        await expect.poll(() => onClose).toHaveBeenCalledOnce();
        expect(sent.map(({ url }) => url)).toEqual(['/api/upload/image', '/api/wishes/wish%2F1']);
        expect(sent[1].body).toMatchObject({ imageId: 'new' });
    });

    it('sends no wish without its photo when the upload fails', async () => {
        const { onClose } = await showDialog(noted);
        const sent = answerRequests('lost');

        await choosePhoto();
        await save.click();

        await expect.element(toast(/server could not be reached/)).toBeVisible();
        await expect.element(photo).toBeVisible();
        await expect.element(save).toBeEnabled();
        expect(sent).toHaveLength(1);
        expect(onClose).not.toHaveBeenCalled();
    });

    it('deletes the photo sent for a save that failed, once closed', async () => {
        const { onClose } = await showDialog(noted);
        onClose.mockImplementation(removeShown);
        const sent = answerRequests(uploaded(), 'lost', Response.json({}));

        await choosePhoto();
        await save.click();
        await expect.element(toast(/server could not be reached/)).toBeVisible();
        await dialog.getByRole('button', { name: 'Cancel' }).click();

        await expect
            .poll(() => sent.at(-1))
            .toEqual({ method: 'DELETE', url: '/api/admin/images', body: { imageIds: ['new'] } });
    });

    // BUG-61: the wish was still sent once the photo had arrived.
    it('saves nothing once closed during the upload, and deletes the photo', async () => {
        const { onClose } = await showDialog(noted);
        onClose.mockImplementation(removeShown);
        const upload = Promise.withResolvers<Response>();
        const sent = answerRequests(upload.promise, new Response(null, { status: 204 }));

        await choosePhoto();
        await save.click();
        await expect.poll(() => sent).toHaveLength(1);
        await dialog.getByRole('button', { name: 'Cancel' }).click();
        await expect.element(dialog).not.toBeInTheDocument();
        upload.resolve(uploaded());

        await expect.poll(() => sent).toHaveLength(2);
        expect(sent[1]).toEqual({
            method: 'DELETE',
            url: '/api/admin/images',
            body: { imageIds: ['new'] }
        });
        expect(navigation.invalidate).not.toHaveBeenCalled();
    });

    // BUG-62: the photo stayed on the server, used by nothing.
    it('deletes the photo sent for a wish that got its wine meanwhile', async () => {
        const props = await showDialog(noted);
        props.onClose.mockImplementation(removeShown);
        const upload = Promise.withResolvers<Response>();
        const sent = answerRequests(upload.promise, saved(), new Response(null, { status: 204 }));

        await choosePhoto();
        await save.click();
        await expect.poll(() => sent).toHaveLength(1);
        props.wish = ofWine;
        upload.resolve(uploaded());

        await expect.poll(() => sent).toHaveLength(3);
        expect(sent[1].body).toEqual({});
        expect(sent[2]).toEqual({
            method: 'DELETE',
            url: '/api/admin/images',
            body: { imageIds: ['new'] }
        });
    });

    it('removes the photo of the wish', async () => {
        await showDialog(noted);
        const sent = answerRequests(saved());

        await dialog.getByRole('button', { name: 'Remove the image' }).click();
        await expect.element(photo).not.toBeInTheDocument();
        await save.click();

        await expect.poll(() => sent[0]?.body).toMatchObject({ imageId: null });
    });

    it('changes nothing once cancelled, or closed from the keyboard', async () => {
        const { onClose } = await showDialog(noted);
        const sent = answerRequests();

        await note.fill('Seen again');
        await dialog.getByRole('button', { name: 'Cancel' }).click();
        expect(onClose).toHaveBeenCalledOnce();
        await userEvent.keyboard('{Escape}');

        expect(onClose).toHaveBeenCalledTimes(2);
        expect(sent).toEqual([]);
    });
});
