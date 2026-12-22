import {
    existsSync,
    mkdirSync,
    readdirSync,
    readFileSync,
    rmSync,
    symlinkSync,
    truncateSync,
    writeFileSync
} from 'node:fs';
import * as fsPromises from 'node:fs/promises';
import path from 'node:path';
import { isHttpError } from '@sveltejs/kit';
import sharp from 'sharp';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '#lib/server/db/index.js';
import { wineImages } from '#lib/server/db/schema.js';
import { importJson } from '#lib/server/features/backup/json-import.js';
import { createManualExport, wipeDatabase } from '#lib/server/features/backup/service.js';
import {
    deleteImages,
    importImagesZip,
    listImageUrls,
    renameImage
} from '#lib/server/features/images/service.js';
import { tidyThumbnails } from '#lib/server/features/images/thumbnails.js';
import { DATA_DIR, IMAGES_DIR } from '#lib/server/paths.js';
import { extractZip } from '#lib/server/zip.js';
import { thumbnailUrl } from '#lib/shared/images.js';
import { fakeEvent } from '../../../../test/event';
import { fileOf, insertImageRow } from '../../../../test/image';
import { backupZip, restore } from '../../../../test/restore';
import { buildZip } from '../../../../test/zip';
import { GET } from './+server';

// The real calls, which some tests count or make fail.
vi.mock('node:fs/promises', async (importOriginal) => {
    const real = await importOriginal<typeof import('node:fs/promises')>();
    return { ...real, open: vi.fn(real.open) };
});

const THUMBS_DIR = path.join(IMAGES_DIR, '.thumbs');
const file = (name: string) => path.join(IMAGES_DIR, name);
const thumbs = () => (existsSync(THUMBS_DIR) ? readdirSync(THUMBS_DIR) : []);

/** The answer to GET `url`, an address of the pages: /uploads/thumbs/<name>, encoded. */
async function getUrl(url: string, headers: Record<string, string> = {}): Promise<Response> {
    const { pathname } = new URL(url, 'http://localhost');
    const name = decodeURIComponent(pathname.slice('/uploads/thumbs/'.length));
    try {
        return await GET(
            fakeEvent<Parameters<typeof GET>[0]>({
                path: url,
                routeId: '/uploads/thumbs/[name]',
                params: { name },
                headers
            })
        );
    } catch (error) {
        // error(404) throws
        if (isHttpError(error)) return new Response(null, { status: error.status });
        throw error;
    }
}
const get = (name: string) => getUrl(`/uploads/thumbs/${encodeURIComponent(name)}`);
const bytesOf = async (response: Response) => Buffer.from(await response.arrayBuffer());

/** An image of one colour, `width` × `height`. */
const plain = (width: number, height: number, background = '#8b1a1a') =>
    sharp({ create: { width, height, channels: 3, background } });

/** Puts an image of the cellar on the disk. */
async function photo(name: string, bytes: Buffer) {
    await insertImageRow(name, name);
    writeFileSync(file(name), bytes);
}

async function expectOriginal(name: string) {
    const response = await get(name);
    expect(response.status).toBe(302);
    expect(response.headers.get('location')).toBe(`/uploads/wines/${encodeURIComponent(name)}`);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(thumbs().filter((entry) => !entry.endsWith('.webp'))).toEqual([]);
}

/** A clock an hour late, so that the pause after a failure is over for the other tests. */
const startPauseInThePast = () =>
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() - 3_600_000 });

/** Runs `check`, with `event` happening once a thumbnail is being made, its image just opened. */
async function whileMaking(event: () => unknown, check: () => Promise<unknown>) {
    const real = vi.mocked(fsPromises.open).getMockImplementation()!;
    vi.mocked(fsPromises.open).mockImplementation(async (...args) => {
        const handle = await real(...args);
        if (String(args[0]).endsWith('label.jpg')) await event();
        return handle;
    });
    try {
        await check();
    } finally {
        vi.mocked(fsPromises.open).mockImplementation(real);
    }
}

let red: Buffer;
let blue: Buffer;
beforeAll(async () => {
    red = await plain(900, 1200).jpeg().toBuffer();
    blue = await plain(900, 1200, '#1a1a8b').jpeg().toBuffer();
});

beforeEach(() => {
    db.delete(wineImages).run();
    for (const name of readdirSync(IMAGES_DIR)) rmSync(file(name), { recursive: true });
    for (const method of ['log', 'warn', 'error'] as const) {
        vi.spyOn(console, method).mockImplementation(() => {});
    }
});
afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
});

describe('GET /uploads/thumbs/<name>', () => {
    it('gives a small WebP copy, cached like the image, and stores it for the next request', async () => {
        await photo('Château #1?.jpg', red);

        const response = await get('Château #1?.jpg');

        expect(response.status).toBe(200);
        expect(Object.fromEntries(response.headers)).toMatchObject({
            'content-type': 'image/webp',
            'cache-control': 'public, max-age=31536000',
            'x-content-type-options': 'nosniff'
        });
        const bytes = await bytesOf(response);
        expect(response.headers.get('content-length')).toBe(String(bytes.length));
        expect(await sharp(bytes).metadata()).toMatchObject({
            format: 'webp',
            width: 480,
            height: 640
        });
        expect(thumbs()).toHaveLength(1);
        expect(readFileSync(path.join(THUMBS_DIR, thumbs()[0]))).toEqual(bytes);
        expect(readFileSync(file('Château #1?.jpg'))).toEqual(red);

        vi.mocked(fsPromises.open).mockClear();
        expect(await bytesOf(await get('Château #1?.jpg'))).toEqual(bytes);
        expect(fsPromises.open).not.toHaveBeenCalled();
    });

    it('answers 304 to a browser that has this version', async () => {
        await photo('label.jpg', red);
        const etag = (await get('label.jpg')).headers.get('etag')!;

        const response = await getUrl('/uploads/thumbs/label.jpg', { 'if-none-match': etag });

        expect(response.status).toBe(304);
    });

    it('turns the image upright and leaves out all its metadata, its position included', async () => {
        const source = await plain(1200, 900)
            .withMetadata({ orientation: 6 })
            .withExifMerge({ IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '45/1 2/1 3/1' } })
            .withXmp('<x:xmpmeta xmlns:x="adobe:ns:meta/"><secret/></x:xmpmeta>')
            .withIccProfile('p3')
            .jpeg()
            .toBuffer();
        const before = await sharp(source).metadata();
        expect(before).toMatchObject({ orientation: 6, width: 1200, height: 900 });
        for (const kind of ['exif', 'xmp', 'icc'] as const) expect(before[kind]).toBeDefined();
        await photo('phone.jpg', source);

        const bytes = await bytesOf(await get('phone.jpg'));

        const after = await sharp(bytes).metadata();
        expect(after).toMatchObject({ width: 480, height: 640 });
        for (const kind of ['exif', 'xmp', 'icc', 'iptc', 'orientation'] as const) {
            expect(after[kind]).toBeUndefined();
        }
        for (const chunk of ['EXIF', 'XMP ', 'ICCP']) expect(bytes.includes(chunk)).toBe(false);
    });

    it('never enlarges an image', async () => {
        await photo('small.png', await plain(60, 40).png().toBuffer());
        const { width, height } = await sharp(await bytesOf(await get('small.png'))).metadata();
        expect([width, height]).toEqual([60, 40]);
    });

    it.each([
        ['JPEG', () => plain(8160, 6144).jpeg()],
        ['progressive JPEG', () => plain(8160, 6144).jpeg({ progressive: true })],
        ['WebP', () => plain(8160, 6144).webp({ effort: 0 })]
    ])('takes a %s of the 50 megapixels of a phone', async (_format, image) => {
        await photo('phone.jpg', await image().toBuffer());
        expect((await get('phone.jpg')).status).toBe(200);
    });

    it('shows the first frame of an animated image', async () => {
        const frames = [
            await plain(50, 50).png().toBuffer(),
            await plain(50, 50, '#1a1a8b').png().toBuffer()
        ];
        const gif = await sharp(frames, { join: { animated: true } })
            .gif()
            .toBuffer();
        expect((await sharp(gif).metadata()).pages).toBe(2);
        await photo('animated.gif', gif);

        const bytes = await bytesOf(await get('animated.gif'));

        const { width, height, pages } = await sharp(bytes).metadata();
        expect([width, height, pages ?? 1]).toEqual([50, 50, 1]);
        const { dominant } = await sharp(bytes).stats();
        expect(dominant.r).toBeGreaterThan(dominant.b);
    });

    it.each([
        ['a missing file', 'missing.jpg'],
        ['a parent folder', '../../data/secret.jpg'],
        ['a parent folder, with backslashes', '..\\..\\data\\secret.jpg'],
        ['`..` itself', '..'],
        ['an empty name', ''],
        ['a null byte', 'label.jpg\0'],
        ['a hidden file', '.label.jpg'],
        ['the folder of the thumbnails', '.thumbs'],
        ['a file of a sub-folder', 'sub/label.jpg'],
        ['a sub-folder', 'sub'],
        ['a symlink', 'link.jpg']
    ])('answers 404 to %s', async (_case, name) => {
        writeFileSync(path.join(DATA_DIR, 'secret.jpg'), red);
        symlinkSync(path.join(DATA_DIR, 'secret.jpg'), file('link.jpg'));
        mkdirSync(file('sub'));
        writeFileSync(file('sub/label.jpg'), red);
        writeFileSync(file('.label.jpg'), red);

        expect((await get(name)).status).toBe(404);
        expect(thumbs()).toEqual([]);
    });
});

describe('the image served in place of a thumbnail', () => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>';

    it.each([
        ['is not an image', () => Buffer.from('not an image')],
        ['is an SVG file under another name', () => Buffer.from(svg)],
        ['is cut short', () => red.subarray(0, red.length / 2)],
        ['has only the signature of an image', () => red.subarray(0, 12)],
        // 56 megapixels in a few hundred KB
        ['has too many pixels', () => plain(8000, 7000).png({ compressionLevel: 9 }).toBuffer()],
        [
            'takes too much memory once decoded, with 16 bits a channel',
            () => plain(6000, 6000).toColourspace('rgb16').png({ compressionLevel: 9 }).toBuffer()
        ],
        [
            'takes too much memory once decoded, as a progressive JPEG',
            () =>
                plain(6000, 6000).jpeg({ progressive: true, chromaSubsampling: '4:4:4' }).toBuffer()
        ]
    ])('is the original when it %s, which is read once', async (_case, bytes) => {
        await photo('label.jpg', await bytes());
        await expectOriginal('label.jpg');

        vi.mocked(fsPromises.open).mockClear();
        await expectOriginal('label.jpg');
        expect(fsPromises.open).not.toHaveBeenCalled();
    });

    it('is the original, never read, when it weighs more than an upload may', async () => {
        await photo('heavy.jpg', red);
        truncateSync(file('heavy.jpg'), 20 * 1024 * 1024 + 1);
        vi.mocked(fsPromises.open).mockClear();

        await expectOriginal('heavy.jpg');

        expect(fsPromises.open).not.toHaveBeenCalled();
    });

    it('is the original while it cannot be read, and its thumbnail comes at the next view', async () => {
        await photo('busy.jpg', red);
        const real = vi.mocked(fsPromises.open).getMockImplementation()!;
        vi.mocked(fsPromises.open).mockImplementation(async (...args) => {
            if (String(args[0]).endsWith('busy.jpg')) throw new Error('EMFILE');
            return real(...args);
        });
        try {
            await expectOriginal('busy.jpg');
        } finally {
            vi.mocked(fsPromises.open).mockImplementation(real);
        }
        expect((await get('busy.jpg')).status).toBe(200);
    });

    it('is the original for a file that is not an image of the cellar', async () => {
        writeFileSync(file('stray.jpg'), red);
        await expectOriginal('stray.jpg');
    });

    it('is the original on a read-only volume, and the thumbnails come back after a minute', async () => {
        await photo('a.jpg', red);
        await photo('b.jpg', blue);
        startPauseInThePast();
        const real = vi.mocked(fsPromises.open).getMockImplementation()!;
        vi.mocked(fsPromises.open).mockImplementation(async (...args) => {
            if (String(args[0]).endsWith('.partial')) throw new Error('EROFS');
            return real(...args);
        });
        try {
            await expectOriginal('a.jpg');
            // Not even tried
            vi.mocked(fsPromises.open).mockClear();
            await expectOriginal('b.jpg');
            expect(fsPromises.open).not.toHaveBeenCalled();
        } finally {
            vi.mocked(fsPromises.open).mockImplementation(real);
        }

        vi.setSystemTime(Date.now() + 61_000);
        expect((await get('a.jpg')).status).toBe(200);
    });

    it('is the original on a full disk, where nothing half written stays', async () => {
        await photo('a.jpg', red);
        startPauseInThePast();
        const real = vi.mocked(fsPromises.open).getMockImplementation()!;
        vi.mocked(fsPromises.open).mockImplementation(async (...args) => {
            const handle = await real(...args);
            if (String(args[0]).endsWith('.partial')) {
                handle.writeFile = async () => {
                    await handle.write('RIFF');
                    throw new Error('ENOSPC');
                };
            }
            return handle;
        });
        try {
            await expectOriginal('a.jpg');
            expect(thumbs()).toEqual([]);
        } finally {
            vi.mocked(fsPromises.open).mockImplementation(real);
        }
        vi.setSystemTime(Date.now() + 61_000);
        expect((await get('a.jpg')).status).toBe(200);
    });
});

describe('thumbnails asked at the same time', () => {
    it('are made once each, one after the other', async () => {
        const names = ['a.jpg', 'b.jpg', 'c.jpg'];
        for (const name of names) await photo(name, red);
        const real = vi.mocked(fsPromises.open).getMockImplementation()!;
        const partials: number[] = [];
        vi.mocked(fsPromises.open).mockImplementation(async (...args) => {
            const handle = await real(...args);
            if (String(args[0]).endsWith('.partial')) {
                partials.push(thumbs().filter((name) => name.endsWith('.partial')).length);
            }
            return handle;
        });
        try {
            const answers = await Promise.all([...names, ...names, ...names].map(get));
            expect(answers.map(({ status }) => status)).toEqual(Array(9).fill(200));
        } finally {
            vi.mocked(fsPromises.open).mockImplementation(real);
        }

        // One file opened for each image, and never two at once
        expect(partials).toEqual([1, 1, 1]);
        expect(thumbs()).toHaveLength(3);
    });

    it('leave nothing behind for an image deleted meanwhile', async () => {
        await photo('label.jpg', red);
        await whileMaking(
            () => deleteImages(['label.jpg'], false),
            async () => expect((await get('label.jpg')).status).toBe(302)
        );
        expect(thumbs()).toEqual([]);
    });

    it('are not given for an image replaced meanwhile, which gets its own next', async () => {
        await photo('label.jpg', red);
        await whileMaking(
            () => writeFileSync(file('label.jpg'), Buffer.concat([blue, Buffer.alloc(9)])),
            () => expectOriginal('label.jpg')
        );
        const { dominant } = await sharp(await bytesOf(await get('label.jpg'))).stats();
        expect(dominant.b).toBeGreaterThan(dominant.r);
        expect(thumbs()).toHaveLength(1);
    });

    it('make a request wait 5 seconds at most, then give the original', async () => {
        await photo('label.jpg', red);
        let release = () => {};
        const blocked = new Promise<void>((resolve) => (release = resolve));
        await whileMaking(
            () => blocked,
            async () => {
                vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
                const answer = get('label.jpg');
                await vi.waitFor(() => expect(vi.getTimerCount()).toBe(1));
                await vi.advanceTimersByTimeAsync(5_000);
                expect((await answer).status).toBe(302);
                vi.useRealTimers();
                release();
                // Still made for the next view
                await vi.waitFor(() =>
                    expect(thumbs()).toEqual([expect.stringMatching(/\.webp$/)])
                );
            }
        );
    });
});

describe('the thumbnail of an image that changes', () => {
    /** The address that the pages give to the thumbnail of the only image. */
    const pageUrl = () => thumbnailUrl(listImageUrls()[0].url);
    const isBlue = async (response: Response) => {
        const { dominant } = await sharp(await bytesOf(response)).stats();
        return dominant.b > dominant.r;
    };

    beforeEach(async () => {
        await photo('label.jpg', red);
        expect((await get('label.jpg')).status).toBe(200);
    });

    it('changes, at a new address, when a ZIP import replaces the image', async () => {
        const before = pageUrl();
        const zip = buildZip([{ name: 'label.jpg', data: blue }]);

        await importImagesZip(fileOf('photos.zip', zip).stream());

        expect(pageUrl()).not.toBe(before);
        expect(await isBlue(await getUrl(pageUrl()))).toBe(true);
        expect(thumbs()).toHaveLength(1);
    });

    it('follows a renamed image', async () => {
        await renameImage('label.jpg', 'margaux.jpg');

        expect(thumbs()).toEqual([]);
        expect((await get('label.jpg')).status).toBe(404);
        expect((await getUrl(pageUrl())).status).toBe(200);
    });

    it('goes with a deleted image', async () => {
        await deleteImages(['label.jpg'], false);

        expect(thumbs()).toEqual([]);
        expect((await get('label.jpg')).status).toBe(404);
    });

    it('is neither in an export nor in a backup, and changes with a JSON import', async () => {
        const { file: exported } = await createManualExport(undefined);
        const folder = path.join(DATA_DIR, 'exported');
        const entries = await extractZip(
            path.join(DATA_DIR, exported.filename),
            folder,
            () => true
        );
        expect(entries.filter((entry) => entry.startsWith('images/'))).toEqual([
            'images/label.jpg'
        ]);
        // A photo that the export lacks, and another image in place of the one it holds
        await photo('other.jpg', red);
        await get('other.jpg');
        writeFileSync(file('label.jpg'), blue);
        expect(await isBlue(await get('label.jpg'))).toBe(true);
        expect(thumbs()).toHaveLength(2);

        await importJson({ filename: exported.filename });

        expect(await isBlue(await get('label.jpg'))).toBe(false);
        expect(thumbs()).toHaveLength(1);
    });

    it('changes with a restore, which removes those of the images gone', async () => {
        await photo('other.jpg', red);
        await get('other.jpg');
        const now = new Date();
        const row = { id: 'label', filename: 'label.jpg', createdAt: now, updatedAt: now };
        const backup = backupZip((database) => database.insert(wineImages).values(row).run(), {
            extraEntries: [{ name: 'images/label.jpg', data: blue }]
        });

        expect((await restore(backup)).status).toBe(200);

        expect(thumbs()).toHaveLength(1);
        expect(await isBlue(await get('label.jpg'))).toBe(true);
        expect(thumbs()).toHaveLength(1);
    });

    it('goes when all data is wiped', async () => {
        await wipeDatabase();
        expect(thumbs()).toEqual([]);
    });

    it('loses at startup what a stop left half written, and the folders of a NAS stay', async () => {
        const [stored] = thumbs();
        writeFileSync(path.join(THUMBS_DIR, `${stored}.1.partial`), 'RIFF');
        mkdirSync(path.join(THUMBS_DIR, '@eaDir'));

        await tidyThumbnails();
        expect(thumbs()).toHaveLength(3);
        await tidyThumbnails({ atStartup: true });
        expect(thumbs().sort()).toEqual(['@eaDir', stored].sort());
    });
});
