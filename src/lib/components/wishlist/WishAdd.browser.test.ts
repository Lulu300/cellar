import { describe, expect, it } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { WISHLIST } from '#lib/shared/dependencies.js';
import { chooseFiles } from '../../../test/browser/files';
import { removeShown, show, toast } from '../../../test/browser/render.svelte';
import { answerRequests, apiRefusal } from '../../../test/browser/requests';
import { navigation, page as appPage } from '../../../test/browser/sveltekit.svelte';
import WishAdd from './WishAdd.svelte';

const form = page.getByRole('form', { name: 'Add a wish' });
const name = form.getByRole('textbox', { name: 'Wine name *' });
const note = form.getByRole('textbox', { name: 'Notes' });
const quantity = form.getByRole('spinbutton', { name: 'Planned quantity' });
const photo = form.getByRole('img', { name: 'Wine preview' });
const add = form.getByRole('button', { name: 'Add the wish' });
const suggestion = (name: string) => form.getByRole('button', { name });
const chosen = form.getByRole('group', { name: 'Wine name' });

const wines = [
    { id: 'clos', name: 'Clos du Test', producer: 'Domaine du Test' },
    { id: 'cuvee', name: 'Cuvée du Test', producer: null }
];

const saved = (imageId: string | null = null) =>
    Response.json({ id: 'wish', imageId }, { status: 201 });
const uploaded = () => Response.json({ imageId: 'new', url: '/uploads/new.jpg' }, { status: 201 });

async function choosePhoto() {
    const canvas = new OffscreenCanvas(1, 1);
    // Without a context, it has no image to give
    canvas.getContext('2d');
    const file = new File([await canvas.convertToBlob()], 'new.png', { type: 'image/png' });
    await chooseFiles(form.getByRole('button', { name: 'Choose a file' }), file);
    await page.getByRole('button', { name: 'Use this photo' }).click();
    await expect.element(photo).toBeVisible();
}

describe('WishAdd', () => {
    it('adds a name with its photo, note and quantity, then empties the form for the next wish', async () => {
        await show(WishAdd, { wines });
        const pending = Promise.withResolvers<Response>();
        const sent = answerRequests(uploaded(), pending.promise);

        await expect.element(add).toBeDisabled();
        await choosePhoto();
        await name.fill('Barolo du Test');
        await note.fill('Seen at the fair');
        await quantity.fill('3');
        await add.click();
        await expect.poll(() => sent).toHaveLength(2);
        await expect.element(add).toBeDisabled();
        pending.resolve(saved('new'));

        await expect.element(name).toHaveValue('');
        await expect.element(note).toHaveValue('');
        await expect.element(quantity).toHaveValue(null);
        await expect.element(photo).not.toBeInTheDocument();
        await expect.element(name).toHaveFocus();
        expect(navigation.invalidate).toHaveBeenCalledExactlyOnceWith(WISHLIST);
        expect(sent[1]).toEqual({
            method: 'POST',
            url: '/api/wishes',
            body: {
                text: 'Barolo du Test',
                note: 'Seen at the fair',
                quantity: 3,
                imageId: 'new'
            }
        });
    });

    it('adds a wine of the cellar chosen among those suggested, and keeps the photo for a name', async () => {
        await show(WishAdd, { wines });
        const pending = Promise.withResolvers<Response>();
        const sent = answerRequests(pending.promise);

        await choosePhoto();
        await name.fill('test clos');
        await suggestion('Clos du Test · Domaine du Test Choose').click();
        await expect.element(chosen).toMatchTextContent('Clos du Test · Domaine du Test');
        await expect
            .element(form.getByText('A wine of your cellar shows its own photos.'))
            .toBeVisible();
        await expect.element(photo).not.toBeInTheDocument();
        await quantity.fill('6');
        await add.click();
        // As after any real answer: the browser takes the focus from a button disabled for a frame.
        await expect.element(add).not.toHaveFocus();
        pending.resolve(saved());

        await expect.element(name).toHaveFocus();
        await expect.element(name).toHaveValue('');
        await expect.element(photo).toBeVisible();
        expect(sent.map(({ body }) => body)).toEqual([
            { definitionId: 'clos', note: '', quantity: 6 }
        ]);
    });

    it('goes back from the wine chosen to the name typed', async () => {
        await show(WishAdd, { wines });
        const sent = answerRequests(saved());

        await name.fill('cuv');
        await suggestion('Cuvée du Test Choose').click();
        await chosen.getByRole('button', { name: 'Choose another wine' }).click();
        await expect.element(name).toHaveValue('cuv');
        await add.click();

        await expect.poll(() => sent[0]?.body).toMatchObject({ text: 'cuv', imageId: null });
    });

    it('does not offer a wine that is already on the list', async () => {
        appPage.data = { ...appPage.data, wishedWines: { clos: 'wish' } };
        await show(WishAdd, { wines });

        await name.fill('test');

        await expect
            .element(suggestion('Clos du Test · Domaine du Test On the list'))
            .toBeDisabled();
        await expect.element(suggestion('Cuvée du Test Choose')).toBeEnabled();
    });

    it('keeps the wish when the server refuses it or cannot be reached, to try again', async () => {
        await show(WishAdd, { wines });
        const pending = Promise.withResolvers<Response>();
        answerRequests(pending.promise, 'lost', saved());

        await name.fill('Barolo du Test');
        await note.fill('Seen at the fair');
        await userEvent.keyboard('{Tab}{Tab}{Enter}');
        await expect.element(add).not.toHaveFocus();
        pending.resolve(apiRefusal(503, 'writes_held'));
        await expect.element(toast(/A restore, an import or a wipe is in progress/)).toBeVisible();
        await expect.element(add).toHaveFocus();
        await userEvent.keyboard('{Enter}');
        await expect.element(toast(/server could not be reached/)).toBeVisible();
        await expect.element(name).toHaveValue('Barolo du Test');
        await expect.element(note).toHaveValue('Seen at the fair');
        expect(navigation.invalidate).not.toHaveBeenCalled();
        await add.click();

        await expect.element(name).toHaveValue('');
    });

    // BUG-62: the list still missed the wish added elsewhere.
    it('loads the list again when the wine was added to it elsewhere, and keeps the wish', async () => {
        await show(WishAdd, { wines });
        answerRequests(apiRefusal(409, 'duplicate_wish', { wishId: 'elsewhere' }));

        await name.fill('test clos');
        await suggestion('Clos du Test · Domaine du Test Choose').click();
        await note.fill('Seen at the fair');
        await add.click();

        await expect.element(toast(/already on your wishlist/)).toBeVisible();
        await expect.poll(() => navigation.invalidate).toHaveBeenCalledExactlyOnceWith(WISHLIST);
        await expect.element(chosen).toMatchTextContent('Clos du Test · Domaine du Test');
        await expect.element(note).toHaveValue('Seen at the fair');
        await expect.element(add).toBeEnabled();
    });

    it('sends nothing for a blank name', async () => {
        await show(WishAdd, { wines });
        const sent = answerRequests();

        await name.fill('   ');
        await expect.element(add).toBeDisabled();
        await userEvent.keyboard('{Enter}');

        expect(sent).toEqual([]);
    });

    // BUG-61: the wish was still added once the photo had arrived.
    it('adds nothing once its page is left during the upload, and deletes the photo', async () => {
        await show(WishAdd, { wines });
        const upload = Promise.withResolvers<Response>();
        const sent = answerRequests(upload.promise, new Response(null, { status: 204 }));

        await choosePhoto();
        await name.fill('Barolo du Test');
        await add.click();
        await expect.poll(() => sent).toHaveLength(1);
        await removeShown();
        upload.resolve(uploaded());

        await expect.poll(() => sent).toHaveLength(2);
        expect(sent[1]).toEqual({
            method: 'DELETE',
            url: '/api/admin/images',
            body: { imageIds: ['new'] }
        });
        expect(navigation.invalidate).not.toHaveBeenCalled();
    });

    // BUG-51: the answer emptied every field, with what was typed since for the next wish.
    it('takes nothing for the next wish until the first is added, then all of it', async () => {
        await show(WishAdd, { wines });
        const upload = Promise.withResolvers<Response>();
        const pending = Promise.withResolvers<Response>();
        answerRequests(upload.promise, pending.promise);

        await choosePhoto();
        await name.fill('Barolo du Test');
        const [noteInput, photoShown] = [note.element() as HTMLElement, photo.element()];
        await add.click();
        const status = page.getByRole('status');
        await expect.element(status).toHaveFocus();
        await expect.element(status).toHaveTextContent('Saving…');
        noteInput.focus();
        await userEvent.keyboard('Too early');
        await expect.element(note).toHaveValue('');
        expect(photoShown.closest('[inert]')).not.toBeNull();
        upload.resolve(uploaded());
        pending.resolve(saved('new'));

        await expect.element(name).toHaveValue('');
        await expect.element(name).toHaveFocus();
        await note.fill('For the next one');
        await expect.element(note).toHaveValue('For the next one');
    });

    it('leaves the keyboard in the field that sent the wish', async () => {
        await show(WishAdd, { wines });
        answerRequests(apiRefusal(503, 'writes_held'), saved());
        await name.fill('Barolo du Test');

        await quantity.fill('3');
        await userEvent.keyboard('{Enter}');
        await expect.element(toast(/A restore, an import or a wipe is in progress/)).toBeVisible();
        await expect.element(quantity).toHaveFocus();
        await userEvent.keyboard('{Enter}');

        await expect.element(name).toHaveValue('');
        await expect.element(quantity).toHaveFocus();
    });
});
