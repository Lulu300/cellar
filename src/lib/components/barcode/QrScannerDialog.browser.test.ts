import QRCode from 'qrcode';
import { describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import {
    answerCamera,
    camera,
    cameraRefusal,
    connectCameras,
    reader
} from '../../../test/browser/camera';
import { show } from '../../../test/browser/render.svelte';
import QrScannerDialog from './QrScannerDialog.svelte';

const dialog = page.getByRole('dialog', { name: 'Scan QR code' });
const cancel = dialog.getByRole('button', { name: 'Cancel' });
const retry = dialog.getByRole('button', { name: 'Try again' });
const starting = dialog.getByText('Starting the camera…');

async function showScanner(options: { continuous?: boolean; feedback?: string } = {}) {
    const onScan = vi.fn();
    const props = await show(QrScannerDialog, { open: true, onScan, ...options });
    return { onScan, props };
}

/** Waits until the scanner has read `count` more pictures. */
async function readMore(count = 1) {
    const before = reader.reads;
    await expect.poll(() => reader.reads).toBeGreaterThanOrEqual(before + count);
}

describe('QrScannerDialog', () => {
    it('gives the code once, closes and releases the camera', async () => {
        const { stream, track } = camera();
        const getUserMedia = answerCamera(stream);
        const { onScan, props } = await showScanner();

        await readMore();
        expect(onScan).not.toHaveBeenCalled();
        reader.inView = 'WINE000012';

        await expect.element(dialog).not.toBeInTheDocument();
        expect(props.open).toBe(false);
        expect(onScan.mock.calls).toEqual([['WINE000012']]);
        expect(track.readyState).toBe('ended');
        // The camera at the back of a phone, and no microphone
        expect(getUserMedia.mock.calls).toMatchObject([
            [{ video: { facingMode: 'environment' }, audio: false }]
        ]);
    });

    it('reads a QR code itself in a browser that has no reader', async () => {
        vi.stubGlobal('BarcodeDetector', undefined);
        const code = document.createElement('canvas');
        await QRCode.toCanvas(code, 'WINE000012', { width: 200 });
        const picture = Object.assign(document.createElement('canvas'), {
            width: 640,
            height: 480
        });
        // In the middle, where the scanner reads
        picture.getContext('2d')!.drawImage(code, 220, 140);
        answerCamera(camera('back', picture).stream);
        const { onScan } = await showScanner();

        await expect.poll(() => onScan).toHaveBeenCalledWith('WINE000012');
        await expect.element(dialog).not.toBeInTheDocument();
    });

    it('counts a code that stays in view once, and again when it comes back', async () => {
        const now = vi.spyOn(Date, 'now').mockReturnValue(1_000_000);
        const { stream, track } = camera();
        answerCamera(stream);
        const { onScan } = await showScanner({ continuous: true });
        await expect.element(dialog).toMatchTextContent('No code scanned');

        reader.inView = 'WINE000012';
        await expect.element(dialog).toMatchTextContent('Last: WINE000012');
        for (const time of [1_001_500, 1_003_000]) {
            now.mockReturnValue(time);
            await readMore(2);
        }
        await expect.element(dialog).toMatchTextContent('1 code scanned');

        reader.inView = undefined;
        await readMore(2);
        now.mockReturnValue(1_005_100);
        reader.inView = 'WINE000012';
        await expect.element(dialog).toMatchTextContent('2 codes scanned');
        reader.inView = 'WINE000013';
        await expect.element(dialog).toMatchTextContent('3 codes scanned');
        await expect.element(dialog).toMatchTextContent('Last: WINE000013');
        expect(onScan.mock.calls.flat()).toEqual(['WINE000012', 'WINE000012', 'WINE000013']);
        expect(track.readyState).toBe('live');

        await dialog.getByRole('button', { name: 'Done' }).click();
        await expect.element(dialog).not.toBeInTheDocument();
        expect(track.readyState).toBe('ended');
    });

    it('says what the page did with the last code instead of the code', async () => {
        answerCamera(camera().stream);
        await showScanner({ continuous: true, feedback: 'WINE000012 is in this case' });

        reader.inView = 'WINE000012';

        await expect.element(dialog).toMatchTextContent('1 code scanned');
        await expect
            .element(dialog.getByRole('status'))
            .toHaveTextContent('WINE000012 is in this case');
        await expect.element(dialog).not.toMatchTextContent('Last: WINE000012');
    });

    it.each([
        ['access is refused', 'NotAllowedError', 'Camera access denied.'],
        ['there is no camera', 'NotFoundError', 'No camera detected'],
        ['another application uses it', 'NotReadableError', 'The scanner could not start.']
    ])('explains that %s, and starts on a new try', async (_case, name, message) => {
        answerCamera(cameraRefusal(name), camera().stream);
        const { onScan } = await showScanner();

        await expect.element(dialog).toMatchTextContent(message);
        await expect.element(starting).not.toBeInTheDocument();
        reader.inView = 'WINE000012';
        await retry.click();

        await expect.poll(() => onScan).toHaveBeenCalledWith('WINE000012');
        await expect.element(dialog).not.toBeInTheDocument();
    });

    it('explains that the page needs HTTPS, or another browser', async () => {
        const secure = vi.spyOn(window, 'isSecureContext', 'get').mockReturnValue(false);
        vi.spyOn(navigator, 'mediaDevices', 'get').mockReturnValue(undefined as never);
        await showScanner();

        await expect.element(dialog).toMatchTextContent('open Cellar over HTTPS');
        secure.mockReturnValue(true);
        await retry.click();
        await expect.element(dialog).toMatchTextContent('open Cellar in another browser');
        await expect.element(retry).toBeEnabled();
    });

    it('releases a camera that it could not start', async () => {
        const { stream, track } = camera();
        answerCamera(stream);
        vi.mocked(navigator.mediaDevices.enumerateDevices).mockRejectedValue(new Error('Lost'));
        await showScanner();

        await expect.element(dialog).toMatchTextContent('The scanner could not start.');
        expect(track.readyState).toBe('ended');
    });

    it('releases a camera allowed after closing, and starts another once opened again', async () => {
        const late = Promise.withResolvers<MediaStream>();
        const [first, second] = [camera(), camera()];
        const getUserMedia = answerCamera(late.promise, second.stream);
        const { onScan, props } = await showScanner();
        await expect.element(starting).toBeVisible();
        await expect.poll(() => getUserMedia).toHaveBeenCalledOnce();
        await cancel.click();
        await expect.element(dialog).not.toBeInTheDocument();

        props.open = true;
        await readMore();
        late.resolve(first.stream);

        await expect.poll(() => first.track.readyState).toBe('ended');
        await readMore();
        expect(second.track.readyState).toBe('live');
        await expect.element(starting).not.toBeInTheDocument();
        reader.inView = 'WINE000012';
        await expect.poll(() => onScan).toHaveBeenCalledOnce();
    });

    it('changes camera, and tries the one chosen again when it does not start', async () => {
        connectCameras(
            { deviceId: 'back', label: 'Back camera' },
            { deviceId: 'front-1234', label: '' }
        );
        const [back, front] = [camera(), camera('front-1234')];
        const getUserMedia = answerCamera(
            back.stream,
            cameraRefusal('OverconstrainedError'),
            front.stream
        );
        await showScanner();
        const choice = dialog.getByLabelText('Select camera');
        await expect.element(choice).toHaveTextContent('Back camera');

        await choice.click();
        await page.getByRole('option', { name: 'Camera front-12' }).click();
        await expect.element(dialog).toMatchTextContent('No camera detected');
        expect(back.track.readyState).toBe('ended');
        await retry.click();

        await expect.element(retry).not.toBeInTheDocument();
        await readMore();
        await expect.element(choice).toHaveTextContent('Camera front-12');
        expect(front.track.readyState).toBe('live');
        const front1234 = [{ video: { deviceId: { exact: 'front-1234' } } }];
        expect(getUserMedia.mock.calls.slice(1)).toMatchObject([front1234, front1234]);
    });

    it('says that the camera was unplugged, and starts it again', async () => {
        const unplugged = camera();
        answerCamera(unplugged.stream, camera().stream);
        const { onScan } = await showScanner();
        await readMore();

        unplugged.track.stop();
        await expect.element(dialog).toMatchTextContent('The camera stopped');
        reader.inView = 'WINE000012';
        await retry.click();

        await expect.poll(() => onScan).toHaveBeenCalledOnce();
    });

    it('releases the camera when its picture cannot be read, and starts it again', async () => {
        const { stream, track } = camera();
        answerCamera(stream, camera().stream);
        const { onScan } = await showScanner();

        reader.inView = new Error('Unreadable');
        await expect.element(dialog).toMatchTextContent('The camera picture could not be read.');
        expect(track.readyState).toBe('ended');
        reader.inView = 'WINE000012';
        await retry.click();

        await expect.poll(() => onScan).toHaveBeenCalledOnce();
    });

    it('reads nothing while its tab is hidden', async () => {
        const { stream, track } = camera();
        answerCamera(stream);
        const { onScan } = await showScanner({ continuous: true });
        await readMore();
        const added = vi.spyOn(document, 'addEventListener');
        const removed = vi.spyOn(document, 'removeEventListener');
        const count = (spy: typeof added | typeof removed) =>
            spy.mock.calls.filter(([type]) => type === 'visibilitychange').length;
        /** 1 while it waits for the tab to show again. */
        const waits = () => count(added) - count(removed);
        const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
        await expect.poll(waits).toBe(1);
        reader.inView = 'WINE000012';
        const more = expect.poll(() => reader.reads, { timeout: 300 }).not.toBe(reader.reads);
        await expect(more).rejects.toThrow();

        hidden.mockReturnValue(false);
        document.dispatchEvent(new Event('visibilitychange'));
        await expect.poll(() => onScan).toHaveBeenCalledOnce();

        hidden.mockReturnValue(true);
        await expect.poll(waits).toBe(1);
        await dialog.getByRole('button', { name: 'Done' }).click();
        await expect.element(dialog).not.toBeInTheDocument();
        await expect.poll(waits).toBe(0);
        expect(track.readyState).toBe('ended');
    });
});
