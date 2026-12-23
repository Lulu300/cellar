import { describe, expect, it } from 'vitest';
import { page } from 'vitest/browser';
import { chooseFiles } from '../../../test/browser/files';
import { show, toast } from '../../../test/browser/render.svelte';
import { answerRequests, apiRefusal } from '../../../test/browser/requests';
import ImagePicker from './ImagePicker.svelte';

const browse = page.getByRole('button', { name: 'Browse existing' });
const search = page.getByRole('textbox', { name: 'Search images by file or wine name' });
const preview = page.getByRole('img', { name: 'Wine preview' });
const stored = (filename: string) => page.getByRole('img', { name: filename });
const editDialog = page.getByRole('dialog', { name: 'Rotate and crop the photo' });

const image = (id: string, ...wines: string[]) => ({
    id,
    filename: `${id}.jpg`,
    url: `/uploads/wines/${id}.jpg`,
    size: 2048,
    wines: wines.map((name) => ({ name })),
    producers: [],
    wishes: []
});
const answer = (...images: ReturnType<typeof image>[]) =>
    Response.json({ images, count: images.length });

/** What the form around the picker sends. */
const sentId = () => document.querySelector<HTMLInputElement>('input[name="imageId"]')!.value;

const showPicker = (initial = { imageId: '', previewUrl: '' }) =>
    show(ImagePicker, { ...initial, file: null as File | null });

/** Chooses a photo of the disk, and opens the dialog that turns and crops it. */
async function choosePhoto(name: string) {
    const canvas = new OffscreenCanvas(40, 20);
    // Without a context, it has no image to give
    canvas.getContext('2d');
    const pixels = await canvas.convertToBlob();
    const file = new File([pixels], name, { type: 'image/png' });
    await chooseFiles(page.getByRole('button', { name: 'Choose a file' }), file);
    await expect.element(editDialog).toBeVisible();
}

const usePhoto = () => editDialog.getByRole('button', { name: 'Use this photo' }).click();

describe('ImagePicker', () => {
    it('gives the stored image found by its wine in place of a photo chosen before, until it is removed', async () => {
        const props = await showPicker();
        await choosePhoto('new.png');
        await usePhoto();
        await expect.element(preview).toBeVisible();
        const listed = Promise.withResolvers<Response>();
        const sent = answerRequests(listed.promise);

        await browse.click();
        await expect.element(page.getByText('Loading images…')).toBeVisible();
        listed.resolve(answer(image('label', 'Clos du Test'), image('cork')));
        await expect.element(stored('cork.jpg')).toBeVisible();
        await search.fill('clos');
        await expect.element(stored('cork.jpg')).not.toBeInTheDocument();
        await stored('label.jpg').click();

        await expect.element(search).not.toBeInTheDocument();
        await expect.element(page.getByText('Current image')).toBeVisible();
        expect(props).toEqual({
            imageId: 'label',
            file: null,
            previewUrl: '/uploads/wines/label.jpg'
        });
        expect(sentId()).toBe('label');
        expect(sent).toMatchObject([{ method: 'GET', url: '/api/admin/images' }]);
        await page.getByRole('button', { name: 'Remove the image' }).click();
        await expect.element(preview).not.toBeInTheDocument();
        expect(props).toEqual({ imageId: '', file: null, previewUrl: '' });
        expect(sentId()).toBe('');
    });

    it('gives the photo chosen in place of a stored image, then nothing once removed', async () => {
        const props = await showPicker({
            imageId: 'label',
            previewUrl: '/uploads/wines/label.jpg'
        });

        await choosePhoto('new.png');
        await usePhoto();
        await expect.element(page.getByText(/New image, sent when you save/)).toBeVisible();
        const { previewUrl } = props;
        await expect.element(preview).toHaveAttribute('src', previewUrl);
        expect(props).toMatchObject({ imageId: '', file: { name: 'new.jpg' } });
        await page.getByRole('button', { name: 'Remove the image' }).click();

        await expect.element(preview).not.toBeInTheDocument();
        expect(props).toEqual({ imageId: '', file: null, previewUrl: '' });
        // The browser no longer keeps the photo removed
        await expect(fetch(previewUrl)).rejects.toThrow();
    });

    it('keeps the stored image when the photo chosen is cancelled', async () => {
        const kept = { imageId: 'label', previewUrl: '/uploads/wines/label.jpg' };
        const props = await showPicker(kept);

        await choosePhoto('new.png');
        await editDialog.getByRole('button', { name: 'Cancel' }).click();
        await expect.element(editDialog).not.toBeInTheDocument();
        expect(props).toEqual({ ...kept, file: null });
    });

    it('says when no image matches the search, and starts with an empty one the next time', async () => {
        await showPicker();
        answerRequests(answer(image('label')));

        await browse.click();
        await search.fill('nothing');
        await expect.element(page.getByText('No image matches this search.')).toBeVisible();
        await browse.click();
        await expect.element(search).not.toBeInTheDocument();
        // Without another request
        await browse.click();

        await expect.element(search).toHaveValue('');
        await expect.element(stored('label.jpg')).toBeVisible();
    });

    it('says when no image is stored yet', async () => {
        await showPicker();
        answerRequests(answer());

        await browse.click();

        await expect.element(page.getByText('No image stored yet.')).toBeVisible();
    });

    it.each([
        ['is refused', () => apiRefusal(500, 'internal_error')],
        ['finds no network', () => 'lost' as const]
    ])('says when the list of images %s, and still takes a photo', async (_why, failure) => {
        const props = await showPicker();
        answerRequests(failure());

        await browse.click();
        await expect.element(toast('Failed to load existing images')).toBeVisible();
        await choosePhoto('new.png');
        await usePhoto();

        await expect.poll(() => props.file?.name).toBe('new.jpg');
    });

    // BUG-32: the failure was kept as an empty list, until the form was opened again.
    it('asks for the images again when browsing after a failure', async () => {
        await showPicker();
        const listed = Promise.withResolvers<Response>();
        const sent = answerRequests('lost', listed.promise);
        const failure = page.getByText('Failed to load existing images');

        await browse.click();
        await toast('Failed to load existing images')
            .getByRole('button', { name: 'Close notification' })
            .click();
        // The panel still says it, rather than that there is no image
        await expect.element(page.getByRole('alert')).not.toBeInTheDocument();
        await expect.element(failure).toBeVisible();
        await expect.element(page.getByText('No image stored yet.')).not.toBeInTheDocument();
        await browse.click();
        await browse.click();

        await expect.element(page.getByText('Loading images…')).toBeVisible();
        // Without another request while this one runs
        await browse.click();
        await browse.click();
        listed.resolve(answer(image('label')));
        await expect.element(stored('label.jpg')).toBeVisible();
        expect(sent).toHaveLength(2);
    });
});
