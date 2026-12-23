import { describe, expect, it } from 'vitest';
import { page } from 'vitest/browser';
import { CELLAR } from '#lib/shared/dependencies.js';
import { chooseFiles } from '../../../test/browser/files';
import { show, toast } from '../../../test/browser/render.svelte';
import { answerRequests, apiRefusal } from '../../../test/browser/requests';
import { navigation, page as appPage } from '../../../test/browser/sveltekit.svelte';
import WinePhotos from './WinePhotos.svelte';

const photo = (imageId: string, main = false) => ({
    imageId,
    url: `/uploads/wines/${imageId}.jpg`,
    main
});
const [label, cork] = [photo('label', true), photo('cork')];

const shown = page.getByRole('img', { name: 'Clos du Test' });
const thumbnail = (number: number) => page.getByRole('button', { name: `Show photo ${number}` });
const chooseFile = page.getByRole('button', { name: 'Choose a file' });
const makeMain = page.getByRole('button', { name: 'Make it the main photo' });
const remove = page.getByRole('button', { name: 'Delete the photo' });
const confirmation = page.getByRole('dialog', { name: 'Confirm' });
const saving = page.getByRole('status').filter({ hasText: 'Saving the photos…' });

const showPhotos = (...photos: ReturnType<typeof photo>[]) =>
    show(WinePhotos, { wineId: 'wine/1', wineName: 'Clos du Test', photos });

const expectShown = (imageId: string) =>
    expect.element(shown).toHaveAttribute('src', `/uploads/thumbs/${imageId}.jpg`);

/** Chooses a photo of the disk, and adds it as it is. */
async function addPhoto() {
    const canvas = new OffscreenCanvas(40, 20);
    // Without a context, it has no image to give
    canvas.getContext('2d');
    const image = await canvas.convertToBlob();
    const file = new File([image], 'new.png', { type: 'image/png' });
    await chooseFiles(chooseFile, file);
    await page.getByRole('button', { name: 'Use this photo' }).click();
}

describe('WinePhotos', () => {
    it('sends a photo added, and shows it without reloading the cellar, as the main one stays', async () => {
        await showPhotos(label);
        const answer = Promise.withResolvers<Response>();
        const sent = answerRequests(answer.promise);

        await addPhoto();
        await expect.element(saving).toBeVisible();
        for (const button of [chooseFile, remove]) await expect.element(button).toBeDisabled();
        answer.resolve(Response.json({ photos: [label, cork] }, { status: 201 }));

        await expectShown('cork');
        await expect.element(thumbnail(2)).toHaveAttribute('aria-pressed', 'true');
        await expect.element(saving).not.toBeInTheDocument();
        await expect.element(chooseFile).toBeEnabled();
        expect(navigation.invalidate).not.toHaveBeenCalled();
        expect(sent).toMatchObject([{ method: 'POST', url: '/api/definitions/wine%2F1/photos' }]);
        expect((sent[0].body as FormData).get('image')).toMatchObject({
            name: 'new.jpg',
            type: 'image/jpeg'
        });
    });

    it('reloads the cellar after the first photo, which becomes the main one', async () => {
        await showPhotos();
        answerRequests(Response.json({ photos: [label] }, { status: 201 }));

        await expect.element(page.getByText('No image available')).toBeVisible();
        await addPhoto();

        await expectShown('label');
        await expect.poll(() => navigation.invalidate).toHaveBeenCalledExactlyOnceWith(CELLAR);
    });

    it('makes the photo shown the main one, and reloads the cellar', async () => {
        await showPhotos(label, cork);
        const sent = answerRequests(
            Response.json({ photos: [photo('cork', true), photo('label')] })
        );

        await expect.element(makeMain).not.toBeInTheDocument();
        await thumbnail(2).click();
        await expectShown('cork');
        await makeMain.click();

        await expect.element(page.getByText('Main photo')).toBeVisible();
        await expectShown('cork');
        await expect.element(thumbnail(1)).toHaveAttribute('aria-pressed', 'true');
        expect(navigation.invalidate).toHaveBeenCalledExactlyOnceWith(CELLAR);
        expect(sent).toEqual([
            {
                method: 'PUT',
                url: '/api/definitions/wine%2F1/main-photo',
                body: { imageId: 'cork' }
            }
        ]);
    });

    it('deletes the photo shown once confirmed, and shows the main one again', async () => {
        await showPhotos(label, cork);
        const sent = answerRequests(new Response(null, { status: 204 }));

        await thumbnail(2).click();
        await remove.click();
        await expect
            .element(confirmation)
            .toMatchTextContent('Its image is deleted too, unless another wine uses it.');
        await confirmation.getByRole('button', { name: 'Cancel' }).click();
        await expect.element(confirmation).not.toBeInTheDocument();
        expect(sent).toEqual([]);
        await remove.click();
        await confirmation.getByRole('button', { name: 'Delete' }).click();

        await expectShown('label');
        await expect.element(thumbnail(1)).not.toBeInTheDocument();
        await expect.element(remove).toBeEnabled();
        expect(navigation.invalidate).not.toHaveBeenCalled();
        expect(sent).toMatchObject([
            { method: 'DELETE', url: '/api/definitions/wine%2F1/photos/cork' }
        ]);
    });

    it('reloads the cellar once the main photo is deleted, and shows the next one', async () => {
        await showPhotos(label, cork);
        answerRequests(new Response(null, { status: 204 }));

        await remove.click();
        await confirmation.getByRole('button', { name: 'Delete' }).click();

        await expectShown('cork');
        await expect.poll(() => navigation.invalidate).toHaveBeenCalledExactlyOnceWith(CELLAR);
    });

    it.each([
        ['the network is lost', () => 'lost' as const, /server could not be reached/],
        ['the server refuses', () => apiRefusal(404, 'not_found'), /This item no longer exists/]
    ])('keeps the photos when %s, and lets the user try again', async (_why, failure, message) => {
        await showPhotos(label, cork);
        await thumbnail(2).click();
        const steps = [
            () => addPhoto(),
            () => makeMain.click(),
            async () => {
                await remove.click();
                await confirmation.getByRole('button', { name: 'Delete' }).click();
            }
        ];

        for (const step of steps) {
            answerRequests(failure());
            await step();
            await expect.element(toast(message)).toBeVisible();
            await expectShown('cork');
            for (const button of [chooseFile, makeMain, remove]) {
                await expect.element(button).toBeEnabled();
            }
            await toast(message).getByRole('button', { name: 'Close notification' }).click();
            await expect.element(toast(message)).not.toBeInTheDocument();
        }
        await expect.element(thumbnail(2)).toBeVisible();
        expect(navigation.invalidate).not.toHaveBeenCalled();
    });

    it('lets a visitor who is not logged in see the photos, but not change them', async () => {
        appPage.data = { ...appPage.data, authenticated: false };
        await showPhotos(label, cork);

        await thumbnail(2).click();

        await expectShown('cork');
        for (const button of [chooseFile, makeMain, remove]) {
            await expect.element(button).not.toBeInTheDocument();
        }
    });
});
