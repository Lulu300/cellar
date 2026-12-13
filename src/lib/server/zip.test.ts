import fs, { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildZip, type ZipEntry } from '../../test/zip';
import { extractZip, fitsExtractionLimits, InvalidZipError, writeZipUpload } from './zip';

// Lower the uncompressed ceiling in this suite so zip-bomb tests exercise the exact same guard in
// milliseconds with a few KiB instead of deflating 2 GiB of zeros. Tests that exercise the 1 MiB
// stored-entry fast path temporarily raise this ceiling above their fixture size.
const { LIMIT, limits } = vi.hoisted(() => ({
    LIMIT: 64 * 1024,
    limits: { maxUncompressedBytes: 64 * 1024 }
}));

vi.mock('#lib/server/zip-limits.js', async (importOriginal) => ({
    ...(await importOriginal<typeof import('#lib/server/zip-limits.js')>()),
    get MAX_ZIP_UNCOMPRESSED_BYTES() {
        return limits.maxUncompressedBytes;
    }
}));

let tempDir: string;
let destDir: string;

beforeEach(() => {
    limits.maxUncompressedBytes = LIMIT;
    tempDir = mkdtempSync(path.join(tmpdir(), 'cellar-zip-test-'));
    destDir = path.join(tempDir, 'extract', 'here');
});

afterEach(() => {
    vi.restoreAllMocks();
    rmSync(tempDir, { recursive: true, force: true });
});

function writeZip(entries: ZipEntry[]): string {
    const zipPath = path.join(tempDir, 'upload.zip');
    writeFileSync(zipPath, buildZip(entries));
    return zipPath;
}

const acceptAll = () => true;

/**
 * Whether the descriptors opened on `file` from now on get closed. yauzl opens and closes the
 * archive with the callback forms of fs.open and fs.close, which the spies see.
 */
function watchDescriptors(file: string): () => boolean {
    const opened: number[] = [];
    const open = fs.open as (...args: unknown[]) => void;
    vi.spyOn(fs, 'open').mockImplementation(((target: fs.PathLike, ...rest: unknown[]) => {
        // The callback comes last, after optional flags and mode.
        const callback = rest.pop() as (error: NodeJS.ErrnoException | null, fd: number) => void;
        open(target, ...rest, (error: NodeJS.ErrnoException | null, fd: number) => {
            if (target === file) opened.push(fd);
            callback(error, fd);
        });
    }) as typeof fs.open);
    const close = vi.spyOn(fs, 'close');
    return () =>
        opened.length > 0 &&
        opened.every((fd) => close.mock.calls.some(([closed]) => closed === fd));
}

describe('writeZipUpload', () => {
    it('batches network chunks but stops reading if the disk fills up', async () => {
        const chunk = new Uint8Array(64 * 1024);
        let chunks = 0;
        const upload = new ReadableStream({
            pull(controller) {
                if (chunks === 64) return controller.close();
                controller.enqueue(chunk);
                chunks++;
            }
        });
        const full = Object.assign(new Error('no space left on device'), { code: 'ENOSPC' });
        vi.spyOn(fs, 'writev').mockImplementationOnce((...args: unknown[]) => {
            const callback = args.at(-1) as (error: Error) => void;
            queueMicrotask(() => callback(full));
        });

        await expect(writeZipUpload(upload, path.join(tempDir, 'upload.zip'))).rejects.toBe(full);
        expect(chunks).toBeLessThan(64);
    });
});
describe('extractZip', () => {
    it('extracts the accepted files, keeping their folders, and skips the rest', async () => {
        const zipPath = writeZip([
            { name: 'cellar.db', data: Buffer.from('database') },
            { name: 'images/' },
            { name: 'images/label.jpg', data: Buffer.from('jpeg bytes'), stored: true },
            { name: 'notes.txt', data: Buffer.from('ignored') }
        ]);

        const extracted = await extractZip(zipPath, destDir, (name) => name !== 'notes.txt');

        expect(extracted).toEqual(['cellar.db', 'images/label.jpg']);
        expect(readFileSync(path.join(destDir, 'cellar.db'), 'utf8')).toBe('database');
        expect(readFileSync(path.join(destDir, 'images/label.jpg'), 'utf8')).toBe('jpeg bytes');
        expect(existsSync(path.join(destDir, 'notes.txt'))).toBe(false);
    });

    it('reads just the bytes of each large stored photo, even when names repeat', async () => {
        limits.maxUncompressedBytes = 4 * 1024 * 1024;
        const name = 'images/label.jpg';
        const data = Buffer.alloc(2 * 1024 * 1024 + 17, 'a');
        data[data.length - 1] = 0xff;
        const zipPath = writeZip([
            { name, data: Buffer.from('first') },
            { name, data, stored: true },
            { name, data: Buffer.from('last') }
        ]);

        const names = await extractZip(zipPath, destDir, acceptAll, 'numbered');
        expect(names).toEqual([name, name, name]);
        expect(readFileSync(path.join(destDir, '1')).equals(data)).toBe(true);
        expect(readFileSync(path.join(destDir, '2'), 'utf8')).toBe('last');
    });

    it('refuses a large stored photo extending past the end of the upload', async () => {
        limits.maxUncompressedBytes = 4 * 1024 * 1024;
        const bytes = buildZip([
            { name: 'photo.jpg', data: Buffer.alloc(1024 * 1024), stored: true }
        ]);
        // The extra field of the local header shifts the claimed start of the data.
        bytes.writeUInt16LE(500, 28);
        const file = path.join(tempDir, 'upload.zip');
        writeFileSync(file, bytes);

        await expect(extractZip(file, destDir, acceptAll, 'numbered')).rejects.toBeInstanceOf(
            InvalidZipError
        );
        expect(existsSync(path.join(destDir, '0'))).toBe(false);
    });

    it.each(['images/../../x', '/tmp/x'])(
        'refuses the entry name %s and writes nothing',
        async (name) => {
            const zipPath = writeZip([{ name, data: Buffer.from('payload') }]);

            await expect(extractZip(zipPath, destDir, acceptAll)).rejects.toBeInstanceOf(
                InvalidZipError
            );
            expect(existsSync(path.join(tempDir, 'extract', 'x'))).toBe(false);
            expect(existsSync(destDir)).toBe(false);
        }
    );

    it('keeps the production uncompressed limit at 2 GiB', async () => {
        const { MAX_ZIP_UNCOMPRESSED_BYTES } = await vi.importActual<
            typeof import('#lib/server/zip-limits.js')
        >('#lib/server/zip-limits.js');
        expect(MAX_ZIP_UNCOMPRESSED_BYTES).toBe(2 * 1024 * 1024 * 1024);
    });

    it('accepts an archive up to the uncompressed limit and refuses a zip bomb over it before inflating', async () => {
        const atLimit = writeZip([{ name: 'cellar.db', data: Buffer.alloc(LIMIT) }]);
        await expect(extractZip(atLimit, destDir, () => false)).resolves.toEqual([]);
        expect(existsSync(destDir)).toBe(false);

        const overLimit = writeZip([{ name: 'cellar.db', data: Buffer.alloc(LIMIT + 1) }]);
        await expect(extractZip(overLimit, destDir, acceptAll)).rejects.toThrow(
            /too large once uncompressed/
        );
        expect(existsSync(destDir)).toBe(false);
    });

    // The sizes are only announced: the limit refuses the archive before reading any entry.
    it('adds up the sizes of all entries, extracted or not, against the limit', async () => {
        // Each under the limit, together over it.
        const declared = Math.floor(LIMIT * 0.6);
        const zipPath = writeZip([
            { name: 'one.bin', data: Buffer.from('x'), uncompressedSize: declared },
            { name: 'two.bin', data: Buffer.from('x'), uncompressedSize: declared }
        ]);

        await expect(extractZip(zipPath, destDir, () => false)).rejects.toThrow(
            /too large once uncompressed/
        );
    });

    it('accepts 10 000 entries and refuses more, before extracting any', async () => {
        const entries = (count: number) =>
            Array.from({ length: count }, (_, i): ZipEntry => ({
                name: `images/${i}.jpg`,
                stored: true
            }));

        await expect(extractZip(writeZip(entries(10_000)), destDir, () => false)).resolves.toEqual(
            []
        );
        await expect(extractZip(writeZip(entries(10_001)), destDir, acceptAll)).rejects.toThrow(
            /more than 10000 entries/
        );
        expect(existsSync(destDir)).toBe(false);
    });

    it.each([
        ['smaller', 10],
        ['larger', 2000]
    ])('refuses a header announcing a size %s than the content', async (_, uncompressedSize) => {
        const zipPath = writeZip([
            { name: 'cellar.db', data: Buffer.alloc(1000, 'a'), uncompressedSize }
        ]);

        await expect(extractZip(zipPath, destDir, acceptAll)).rejects.toBeInstanceOf(
            InvalidZipError
        );
    });

    it('refuses corrupt deflate data without leaking the file descriptor', async () => {
        // 0xff starts a block of type 3, which deflate does not define. The data must outlast the
        // stream buffers: a stream that read it all lets go of the archive by itself.
        const zipPath = writeZip([
            {
                name: 'cellar.db',
                data: Buffer.alloc(100),
                compressed: Buffer.alloc(1024 * 1024, 0xff)
            }
        ]);
        const allClosed = watchDescriptors(zipPath);

        await expect(extractZip(zipPath, destDir, acceptAll)).rejects.toBeInstanceOf(
            InvalidZipError
        );
        // yauzl closes the archive asynchronously once its last stream is gone.
        await vi.waitFor(() => expect(allClosed()).toBe(true));
    });

    it('refuses a file that is not a zip', async () => {
        const zipPath = path.join(tempDir, 'upload.zip');
        writeFileSync(zipPath, 'not a zip');

        await expect(extractZip(zipPath, destDir, acceptAll)).rejects.toBeInstanceOf(
            InvalidZipError
        );
    });
});

describe('fitsExtractionLimits', () => {
    it('matches extractZip entry count and uncompressed byte limits', () => {
        expect(fitsExtractionLimits(10_000, LIMIT)).toBe(true);
        expect(fitsExtractionLimits(10_001, 0)).toBe(false);
        expect(fitsExtractionLimits(2, LIMIT + 1)).toBe(false);
    });
});
