import { vi } from 'vitest';

/** What the scanner reads, in place of what the camera films: a test sets `inView`. */
export const reader = {
    /** The code before the camera, or why its picture cannot be read. */
    inView: undefined as string | Error | undefined,
    /** How many pictures were read. */
    reads: 0
};

/** The browser's own reader, which Chromium has on a Mac and not on Linux: the same on both. */
class FakeBarcodeDetector {
    static getSupportedFormats = async () => ['code_128', 'qr_code'];

    async detect() {
        reader.reads++;
        if (reader.inView instanceof Error) throw reader.inView;
        return reader.inView ? [{ rawValue: reader.inView, format: 'code_128' }] : [];
    }
}

/** An error of the browser, which the app knows by its name. */
export const cameraRefusal = (name: string) => new DOMException('In English, for the logs', name);

const getUserMedia = vi.fn<MediaDevices['getUserMedia']>(async () => {
    throw cameraRefusal('NotFoundError');
});
const enumerateDevices = vi.fn(async (): Promise<MediaDeviceInfo[]> => []);

/** Keeps the tests off the cameras of the machine: setup.ts calls it once for each file. */
export function catchCamera() {
    Object.assign(navigator.mediaDevices, { getUserMedia, enumerateDevices });
}

/** No code in view, and the fake reader back in place: setup.ts calls it before each test. */
export function resetCamera() {
    Object.assign(reader, { inView: undefined, reads: 0 });
    vi.stubGlobal('BarcodeDetector', FakeBarcodeDetector);
}

/** A camera that films `canvas`. Its track ends when the app releases it. */
export function camera(deviceId = 'back', canvas = document.createElement('canvas')) {
    // A canvas only films once something is drawn on it.
    canvas.getContext('2d')!.fillRect(0, 0, 1, 1);
    const stream = canvas.captureStream();
    const [track] = stream.getVideoTracks();
    vi.spyOn(track, 'getSettings').mockReturnValue({ deviceId });
    return { stream, track };
}

/**
 * What the browser answers to the next requests for a camera: a stream, one that comes later, or a
 * refusal. It finds no camera for the others. Returns the mock, to read what the app asked for.
 */
export function answerCamera(...answers: (MediaStream | Promise<MediaStream> | DOMException)[]) {
    for (const answer of answers) {
        getUserMedia.mockImplementationOnce(async () => {
            if (answer instanceof DOMException) throw answer;
            return answer;
        });
    }
    return getUserMedia;
}

/** The cameras that the browser lists once one is allowed. */
export function connectCameras(...cameras: { deviceId: string; label: string }[]) {
    enumerateDevices.mockResolvedValue(
        cameras.map((device) => ({ kind: 'videoinput', ...device }) as MediaDeviceInfo)
    );
}
