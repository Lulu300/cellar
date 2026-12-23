import { describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { createBarcodeDetector } from '#lib/utils/barcode-scanner.js';
import { show } from '../../../test/browser/render.svelte';
import { downloads } from '../../../test/browser/requests';
import BarcodeDialog from './BarcodeDialog.svelte';

const dialog = page.getByRole('dialog', { name: 'Barcode & QR code' });
const download = (name: string) => dialog.getByRole('button', { name });

async function showDialog(barcodeValue: string) {
    const onClose = vi.fn();
    const props = await show(BarcodeDialog, { open: true, barcodeValue, onClose });
    return { props, onClose };
}

/** What the app's own reader finds in an image. */
async function read(image: Blob) {
    vi.stubGlobal('BarcodeDetector', undefined);
    const picture = new Image();
    picture.src = URL.createObjectURL(image);
    await picture.decode();
    const canvas = document.createElement('canvas');
    [canvas.width, canvas.height] = [picture.width, picture.height];
    canvas.getContext('2d')!.drawImage(picture, 0, 0);
    const codes = await (await createBarcodeDetector()).detect(canvas);
    return codes.map(({ format, rawValue }) => ({ format, rawValue }));
}

describe('BarcodeDialog', () => {
    it('gives the barcode and the QR code as files that a scanner reads', async () => {
        const files = vi.spyOn(URL, 'createObjectURL');
        await showDialog('CEL0000042');
        await expect.element(dialog.getByRole('img', { name: 'CEL0000042' })).toBeVisible();
        const canvas = document.querySelector('canvas')!;
        const { width, height } = canvas;
        const blank = Object.assign(document.createElement('canvas'), { width, height });
        await expect.poll(() => canvas.toDataURL()).not.toBe(blank.toDataURL());

        await download('Download barcode').click();
        await download('Download QR code').click();

        await expect
            .poll(() => downloads.map(({ filename }) => filename))
            .toEqual(['barcode-CEL0000042.svg', 'qrcode-CEL0000042.png']);
        const [[barcode], [qrCode]] = files.mock.calls as [Blob][];
        expect(await read(barcode)).toEqual([{ format: 'code_128', rawValue: 'CEL0000042' }]);
        expect(await read(qrCode)).toEqual([{ format: 'qr_code', rawValue: 'CEL0000042' }]);
    });

    it('offers the QR code alone for a code that a barcode cannot hold', async () => {
        await showDialog('Château 1');

        await expect.element(dialog).toMatchTextContent('This code cannot be drawn as a barcode');
        await expect.element(download('Download barcode')).not.toBeInTheDocument();
        await expect.element(download('Download QR code')).toBeEnabled();
    });

    it.each([320, 360, 390, 1280])('keeps the QR code square at %i px', async (width) => {
        await page.viewport(width, 740);
        await showDialog('CEL0000042');
        const canvas = document.querySelector('canvas')!;
        // Set by the drawing
        await expect.poll(() => canvas.style.width).toBe('300px');

        const box = canvas.getBoundingClientRect();

        expect(box.height).toBeCloseTo(box.width, 1);
        expect(box.right).toBeLessThanOrEqual(width);
    });

    it('tells the page that it was closed', async () => {
        const { props, onClose } = await showDialog('CEL0000042');

        await dialog.getByRole('button', { name: 'Close' }).click();

        await expect.element(dialog).not.toBeInTheDocument();
        expect(props.open).toBe(false);
        expect(onClose).toHaveBeenCalledOnce();
    });
});
