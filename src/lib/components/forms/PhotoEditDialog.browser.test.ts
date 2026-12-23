import { describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { show, toast } from '../../../test/browser/render.svelte';
import PhotoEditDialog from './PhotoEditDialog.svelte';

const dialog = page.getByRole('dialog', { name: 'Rotate and crop the photo' });
const frame = dialog.getByRole('button', { name: /^Crop frame/ });
const use = dialog.getByRole('button', { name: 'Use this photo' });
const UNREADABLE = 'This file cannot be read as an image.';

/** A photo of 400 × 200 pixels: red and green above, blue and white below. */
async function photo(name = 'label.png') {
    const canvas = new OffscreenCanvas(400, 200);
    const context = canvas.getContext('2d')!;
    for (const [index, color] of ['red', 'lime', 'blue', 'white'].entries()) {
        context.fillStyle = color;
        context.fillRect((index % 2) * 200, Math.floor(index / 2) * 100, 200, 100);
    }
    return new File([await canvas.convertToBlob()], name, { type: 'image/png' });
}

/** The size of the photo given to the parent, and the colours of its four quarters, as above. */
async function described(file: File) {
    const image = await createImageBitmap(file);
    const { width, height } = image;
    const context = new OffscreenCanvas(width, height).getContext('2d')!;
    context.drawImage(image, 0, 0);
    const colorAt = (x: number, y: number) => {
        const [red, green, blue] = context.getImageData(x * width, y * height, 1, 1).data;
        // JPEG changes a colour slightly
        return [red, green, blue].map((value) => (value > 127 ? 1 : 0)).join('');
    };
    const names: Record<string, string> = {
        100: 'red',
        '010': 'lime',
        '001': 'blue',
        111: 'white'
    };
    const colors = [
        colorAt(0.25, 0.25),
        colorAt(0.75, 0.25),
        colorAt(0.25, 0.75),
        colorAt(0.75, 0.75)
    ];
    return { width, height, colors: colors.map((color) => names[color]) };
}

async function showDialog(file: File) {
    const [onDone, onCancel] = [vi.fn<(photo: File) => void>(), vi.fn()];
    const props = await show(PhotoEditDialog, { file: file as File | null, onDone, onCancel });
    return { props, onDone, onCancel };
}

/** Uses the photo as it is shown, and describes what the parent gets. */
async function usePhoto(onDone: ReturnType<typeof vi.fn<(photo: File) => void>>) {
    await use.click();
    await expect.poll(() => onDone).toHaveBeenCalledOnce();
    return described(onDone.mock.calls[0][0]);
}

/** Drags the point `from` of the photo to `to`, both in pixels from its top left corner. */
async function drag(from: [number, number], to: [number, number]) {
    await expect.element(frame).toBeVisible();
    // Behind the frame, and still while the frame moves
    const preview = frame.element().parentElement!.querySelector('canvas')!;
    await userEvent.dragAndDrop(preview, preview, {
        sourcePosition: { x: from[0], y: from[1] },
        targetPosition: { x: to[0], y: to[1] },
        force: true
    });
}

describe('PhotoEditDialog', () => {
    it('gives the whole photo as a JPEG when nothing is changed', async () => {
        const { onDone, onCancel } = await showDialog(await photo('label.2024.png'));

        expect(await usePhoto(onDone)).toEqual({
            width: 400,
            height: 200,
            colors: ['red', 'lime', 'blue', 'white']
        });
        expect(onDone.mock.calls[0][0]).toMatchObject({
            name: 'label.2024.jpg',
            type: 'image/jpeg'
        });
        expect(onCancel).not.toHaveBeenCalled();
    });

    it('turns the photo to each side', async () => {
        const { onDone } = await showDialog(await photo());

        await dialog.getByRole('button', { name: 'Rotate right' }).click();
        await dialog.getByRole('button', { name: 'Rotate right' }).click();
        await dialog.getByRole('button', { name: 'Rotate left' }).click();

        expect(await usePhoto(onDone)).toEqual({
            width: 200,
            height: 400,
            colors: ['blue', 'red', 'white', 'lime']
        });
    });

    it('crops to the frame, resized by its corner and then moved with the mouse', async () => {
        const { onDone } = await showDialog(await photo());

        await drag([395, 195], [195, 95]);
        await drag([100, 50], [300, 50]);

        expect(await usePhoto(onDone)).toEqual({
            width: 200,
            height: 100,
            colors: ['lime', 'lime', 'lime', 'lime']
        });
    });

    it('keeps the same part of the photo when it turns after the crop', async () => {
        const { onDone } = await showDialog(await photo());

        await drag([395, 195], [195, 95]);
        await dialog.getByRole('button', { name: 'Rotate left' }).click();

        expect(await usePhoto(onDone)).toEqual({
            width: 100,
            height: 200,
            colors: ['red', 'red', 'red', 'red']
        });
    });

    it('crops from the keyboard: Shift and the arrows resize the frame, the arrows move it', async () => {
        const { onDone } = await showDialog(await photo());

        await expect.element(frame).toBeVisible();
        frame.element().focus();
        // 25 steps of 2 %: half of each side
        await userEvent.keyboard('{Shift>}{ArrowLeft>25/}{ArrowUp>25/}{/Shift}{ArrowDown>25/}');

        expect(await usePhoto(onDone)).toEqual({
            width: 200,
            height: 100,
            colors: ['blue', 'blue', 'blue', 'blue']
        });
    });

    it('goes back to the whole photo', async () => {
        const { onDone } = await showDialog(await photo());

        await drag([395, 195], [195, 95]);
        await dialog.getByRole('button', { name: 'Whole photo' }).click();

        expect(await usePhoto(onDone)).toMatchObject({ width: 400, height: 200 });
    });

    it('refuses a file that is not an image, and says so', async () => {
        const { onDone, onCancel } = await showDialog(new File(['text'], 'notes.jpg'));

        await expect.element(toast(UNREADABLE)).toBeVisible();
        expect(onCancel).toHaveBeenCalledOnce();
        await expect.element(use).toBeDisabled();
        expect(onDone).not.toHaveBeenCalled();
    });

    it('tells the form when it is closed with Escape', async () => {
        const { onDone, onCancel } = await showDialog(await photo());

        await expect.element(use).toBeEnabled();
        await userEvent.keyboard('{Escape}');

        await expect.poll(() => onCancel).toHaveBeenCalledOnce();
        expect(onDone).not.toHaveBeenCalled();
    });

    it('says when the photo cannot be prepared, and lets the user try again', async () => {
        const { onDone } = await showDialog(await photo());
        vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementationOnce((callback) =>
            callback(null)
        );

        await use.click();
        await expect.element(toast(UNREADABLE)).toBeVisible();
        expect(onDone).not.toHaveBeenCalled();

        expect(await usePhoto(onDone)).toMatchObject({ width: 400, height: 200 });
    });

    it('does not give a photo cancelled while it was being prepared', async () => {
        const { props, onDone, onCancel } = await showDialog(await photo());
        const encoded = Promise.withResolvers<void>();
        vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementationOnce((callback) =>
            encoded.promise.then(() => callback(new Blob(['photo'])))
        );
        onCancel.mockImplementation(() => (props.file = null));

        await dialog.getByRole('button', { name: 'Rotate right' }).click();
        await use.click();
        await expect.element(dialog.getByRole('button', { name: 'Preparing…' })).toBeDisabled();
        await dialog.getByRole('button', { name: 'Cancel' }).click();
        await expect.element(dialog).not.toBeInTheDocument();
        encoded.resolve();

        // The next photo starts the right way up, and is the only one given
        props.file = await photo('next.png');
        expect(await usePhoto(onDone)).toMatchObject({ width: 400, height: 200 });
        expect(onDone.mock.calls[0][0].name).toBe('next.jpg');
    });
});
