import { afterEach, expect, it, vi } from 'vitest';
import { cdp, page } from 'vitest/browser';
import { chooseFiles } from '../../../test/browser/files';
import { show } from '../../../test/browser/render.svelte';
import PhotoCapture from './PhotoCapture.svelte';

/** Makes the browser that of a phone, whose pointer is a finger, or of a computer. */
const touchScreen = (enabled: boolean) =>
    cdp().send('Emulation.setTouchEmulationEnabled', { enabled });

afterEach(() => touchScreen(false));

it('takes a photo with the camera of a phone, which it does not offer on a computer', async () => {
    const onPhoto = vi.fn<(photo: File) => void>();
    const click = vi.spyOn(HTMLInputElement.prototype, 'click');
    const take = page.getByRole('button', { name: 'Take a photo' });
    const canvas = new OffscreenCanvas(40, 20);
    // Without a context, it has no image to give
    canvas.getContext('2d');
    const photo = await canvas.convertToBlob();
    await show(PhotoCapture, { onPhoto });

    await expect.element(page.getByRole('button', { name: 'Choose a file' })).toBeVisible();
    await expect.element(take).not.toBeInTheDocument();
    await touchScreen(true);
    await chooseFiles(take, new File([photo], 'camera.png', { type: 'image/png' }));
    await page.getByRole('button', { name: 'Use this photo' }).click();

    await expect.poll(() => onPhoto.mock.calls[0]?.[0].name).toBe('camera.jpg');
    await expect.element(page.getByRole('dialog')).not.toBeInTheDocument();
    const input = click.mock.contexts[0] as HTMLInputElement;
    // On a phone, this attribute opens the camera on the back rather than the files
    expect(input).toHaveAttribute('capture', 'environment');
    // Otherwise, the browser would not tell that the same file is chosen again
    expect(input.files).toHaveLength(0);
});
