import {
    closeSync,
    openSync,
    readdirSync,
    readFileSync,
    rmSync,
    utimesSync,
    writeFileSync
} from 'node:fs';
import * as fsPromises from 'node:fs/promises';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '#lib/server/db/index.js';
import { producers, wineImages } from '#lib/server/db/schema.js';
import { DATA_DIR, IMAGES_DIR } from '#lib/server/paths.js';
import {
    fileOf,
    GPS_MARK,
    insertImageRow,
    jpegBytes,
    photoWithPlace
} from '../../../../test/image';
import { createManualBackup, createManualExport } from '../backup/service';
import { buildZip } from '../../../../test/zip';
import {
    deleteImages,
    importImagesZip,
    dropUnusedImages,
    imageUrlsForIds,
    listImagesWithStats,
    listImageUrls,
    renameImage,
    uploadImage,
    uploadImages,
    zipImages
} from './service';

// The real calls, which one test counts.
vi.mock('node:fs/promises', async (importOriginal) => {
    const real = await importOriginal<typeof import('node:fs/promises')>();
    return { ...real, stat: vi.fn(real.stat) };
});

beforeEach(() => {
    db.delete(producers).run();
    db.delete(wineImages).run();
    for (const name of readdirSync(IMAGES_DIR)) rmSync(path.join(IMAGES_DIR, name));
});

const imagePath = (name: string) => path.join(IMAGES_DIR, name);

describe('uploadImages', () => {
    it('saves each image under a new name, and reports the files that are not images', async () => {
        const result = await uploadImages([
            fileOf('label.jpg', jpegBytes('label')),
            fileOf('notes.txt', Buffer.from('not an image'))
        ]);

        expect(result.successful).toEqual([
            expect.objectContaining({
                originalFilename: 'label.jpg',
                filename: expect.stringMatching(/^wine-.*\.jpg$/)
            })
        ]);
        expect(result.failed).toEqual([
            { filename: 'notes.txt', error: 'File must be a JPEG, PNG, WebP or GIF image' }
        ]);
        expect(readdirSync(IMAGES_DIR)).toEqual([result.successful[0].filename]);
        expect(listImageUrls()).toEqual([
            {
                id: result.successful[0].imageId,
                url: `/uploads/wines/${result.successful[0].filename}`
            }
        ]);
    });

    it('gives a new image a plain URL, even when a second ends while its row is made', async () => {
        vi.useFakeTimers({ toFake: ['Date'], now: Date.UTC(2026, 0, 1) });
        const RealDate = Date;
        vi.stubGlobal(
            'Date',
            class extends RealDate {
                constructor(...args: [number?]) {
                    super(...(args as [number]));
                    vi.advanceTimersByTime(1000);
                }
            }
        );
        try {
            await uploadImage(fileOf('label.jpg', jpegBytes('label')));
        } finally {
            vi.unstubAllGlobals();
            vi.useRealTimers();
        }
        expect(listImageUrls()[0].url).toMatch(/\.jpg$/);
    });

    it('stores a photo without its place, from the form of a wine or the admin page', async () => {
        const photo = await photoWithPlace();
        expect(photo.includes(GPS_MARK)).toBe(true);

        const { filename, size } = await uploadImage(fileOf('label.jpg', photo));
        await uploadImages([fileOf('label.jpg', photo)]);

        const stored = readdirSync(IMAGES_DIR).map((name) => readFileSync(imagePath(name)));
        expect(stored).toHaveLength(2);
        for (const bytes of stored) expect(bytes.includes(GPS_MARK)).toBe(false);
        expect(readFileSync(imagePath(filename))).toHaveLength(size);
    });

    it('refuses a request without images', async () => {
        await expect(uploadImages([])).rejects.toMatchObject({ status: 422 });
    });
});

describe('importImagesZip', () => {
    const file = path.join(IMAGES_DIR, 'label.jpg');
    const original = jpegBytes('old');
    const replacement = jpegBytes('new');

    beforeEach(async () => {
        await insertImageRow('label', 'label.jpg');
        writeFileSync(file, original);
    });

    it('replaces a photo without changing the file already open by a reader', async () => {
        const archive = buildZip([{ name: 'label.jpg', data: replacement, stored: true }]);
        const reader = openSync(file, 'r');
        try {
            await importImagesZip(fileOf('photos.zip', archive).stream());
            expect(readFileSync(file)).toEqual(replacement);
            expect(readFileSync(reader)).toEqual(original);
        } finally {
            closeSync(reader);
        }
        expect(readdirSync(IMAGES_DIR)).toEqual(['label.jpg']);
    });

    it('copies a photo without its place', async () => {
        const photo = await photoWithPlace();
        const archive = buildZip([{ name: 'label.jpg', data: photo, stored: true }]);

        const { successful } = await importImagesZip(fileOf('photos.zip', archive).stream());

        expect(successful).toBe(1);
        const copied = readFileSync(file);
        expect(copied.includes(GPS_MARK)).toBe(false);
        expect(copied.length).toBeGreaterThan(100);
    });

    it('gives a replaced photo a new URL, as browsers keep the old one for a year', async () => {
        const urls = [listImageUrls()[0].url];
        // Twice within a second, the precision of the dates of the rows
        for (const name of ['new', 'newer']) {
            const archive = buildZip([{ name: 'label.jpg', data: jpegBytes(name) }]);
            await importImagesZip(fileOf('photos.zip', archive).stream());
            urls.push(listImageUrls()[0].url);
        }

        expect(urls[0]).toBe('/uploads/wines/label.jpg');
        expect(urls[1]).toMatch(/^\/uploads\/wines\/label\.jpg\?v=\d+$/);
        expect(new Set(urls).size).toBe(3);
    });

    it('leaves photos untouched if a later entry is corrupt, even an unknown one', async () => {
        const archive = buildZip([
            { name: 'label.jpg', data: replacement, stored: true },
            { name: 'other.jpg', compressed: Buffer.from([0xff]) }
        ]);
        await expect(importImagesZip(fileOf('photos.zip', archive).stream())).rejects.toMatchObject(
            {
                status: 422
            }
        );
        expect(readFileSync(file)).toEqual(original);
        expect(readdirSync(IMAGES_DIR)).toEqual(['label.jpg']);
    });
});

describe('zipImages', () => {
    it('zips the files of the images that exist, and answers 404 when none does', async () => {
        const { successful } = await uploadImages([fileOf('label.jpg', jpegBytes('label'))]);
        const { imageId, filename } = successful[0];

        const { body } = await zipImages(['unknown', imageId]);
        const zip = Buffer.from(await new Response(body).arrayBuffer());
        expect(zip.subarray(0, 2).toString()).toBe('PK');
        expect(zip.includes(Buffer.from(filename))).toBe(true);

        rmSync(path.join(IMAGES_DIR, filename));
        writeFileSync(path.join(IMAGES_DIR, 'other.jpg'), jpegBytes('other'));
        await expect(zipImages([imageId])).rejects.toMatchObject({ status: 404 });
        await expect(zipImages(['unknown'])).rejects.toMatchObject({ status: 404 });
    });

    it('removes its temporary zip once the zip is read, or once the download is cancelled', async () => {
        const { successful } = await uploadImages([fileOf('label.jpg', jpegBytes('label'))]);
        const tempZips = () => readdirSync(DATA_DIR).filter((name) => name.startsWith('temp-'));
        // The zip of the test before is removed once its stream closes
        await vi.waitFor(() => expect(tempZips()).toEqual([]));

        const read = await zipImages([successful[0].imageId]);
        expect(tempZips()).toHaveLength(1);
        await new Response(read.body).arrayBuffer();
        await vi.waitFor(() => expect(tempZips()).toEqual([]));

        const cancelled = await zipImages([successful[0].imageId]);
        await cancelled.body.cancel();
        await vi.waitFor(() => expect(tempZips()).toEqual([]));
    });
});

describe('an image deleted or renamed while an archive is written', () => {
    const archived = {
        backup: async () => zipOf((await createManualBackup(undefined)).filename),
        export: async () => zipOf((await createManualExport(undefined)).file.filename),
        download: async () => {
            const { body } = await zipImages(['deleted', 'renamed', 'kept']);
            return Buffer.from(await new Response(body).arrayBuffer());
        }
    };
    const zipOf = (name: string) => {
        const bytes = readFileSync(path.join(DATA_DIR, name));
        rmSync(path.join(DATA_DIR, name));
        return bytes;
    };

    it.each(['backup', 'export', 'download'] as const)(
        'is in the %s, which does not fail, and its file goes once it is done',
        async (kind) => {
            for (const id of ['deleted', 'renamed', 'kept']) {
                await insertImageRow(id, `${id}.jpg`);
                writeFileSync(imagePath(`${id}.jpg`), jpegBytes(`photo ${id}`));
            }

            const old = new Date('2026-01-01');
            utimesSync(imagePath('renamed.jpg'), old, old);

            const writing = archived[kind]();
            await deleteImages(['deleted'], false);
            const renamed = await renameImage('renamed', 'other.jpg');

            expect(renamed).toMatchObject({ filename: 'other.jpg', lastModified: old });
            expect(listImageUrls().map(({ id }) => id)).not.toContain('deleted');
            const zip = await writing;
            for (const id of ['deleted', 'renamed', 'kept']) {
                expect(zip.includes(jpegBytes(`photo ${id}`))).toBe(true);
            }
            expect(readdirSync(IMAGES_DIR).sort()).toEqual(['kept.jpg', 'other.jpg']);
            expect(readFileSync(imagePath('other.jpg'))).toEqual(jpegBytes('photo renamed'));
        }
    );

    it.each(['backup', 'export', 'download'] as const)(
        'does not fail the %s that starts during its deletion',
        async (kind) => {
            for (const id of ['deleted', 'renamed', 'kept']) {
                await insertImageRow(id, `${id}.jpg`);
                writeFileSync(imagePath(`${id}.jpg`), jpegBytes(`photo ${id}`));
            }

            const deleting = deleteImages(['deleted', 'renamed'], false);
            const zip = await archived[kind]();
            await deleting;

            expect(zip.includes(jpegBytes('photo kept'))).toBe(true);
            expect(readdirSync(IMAGES_DIR)).toEqual(['kept.jpg']);
        }
    );

    it('keeps the file of an image that came back meanwhile under the same name', async () => {
        await insertImageRow('label', 'label.jpg');
        writeFileSync(imagePath('label.jpg'), jpegBytes('label'));

        const writing = archived.backup();
        await deleteImages(['label'], false);
        await insertImageRow('back', 'label.jpg');
        await writing;

        expect(readdirSync(IMAGES_DIR)).toEqual(['label.jpg']);
    });
});

// A producer's photo is a use like a wine's (FEAT-07): the admin must not offer it as unused.
describe('the photo of a producer', () => {
    async function producerWithPhoto() {
        const { imageId } = await uploadImage(fileOf('estate.jpg', jpegBytes('estate')));
        db.insert(producers).values({ id: 'huet', name: 'Huet', imageId }).run();
        return imageId;
    }

    it('lists the producer as a user of the image, and keeps it from a cleanup', async () => {
        const imageId = await producerWithPhoto();

        const [image] = await listImagesWithStats();
        expect(image).toMatchObject({ id: imageId, producers: [{ id: 'huet', name: 'Huet' }] });
        expect(db.transaction((tx) => dropUnusedImages([imageId], tx))).toEqual([]);
    });

    it('refuses its deletion without force, and takes it from the producer with force', async () => {
        const imageId = await producerWithPhoto();

        await expect(deleteImages([imageId], false)).rejects.toMatchObject({ code: 'in_use' });
        await deleteImages([imageId], true);
        expect(db.select().from(producers).get()?.imageId).toBeNull();
    });
});

describe('listImagesWithStats', () => {
    // More than are stated at once, with dates in another order than the rows.
    const count = 100;
    const dateOf = (index: number) => new Date(Date.UTC(2020, 0, 1 + ((index * 37) % count)));

    async function library() {
        for (let index = 0; index < count; index++) {
            await insertImageRow(`image-${index}`, `${index}.jpg`);
            const file = path.join(IMAGES_DIR, `${index}.jpg`);
            writeFileSync(file, 'x'.repeat(index + 1));
            utimesSync(file, dateOf(index), dateOf(index));
        }
    }

    it('states a bounded number of files at once, and lists every image newest first', async () => {
        await library();
        const stat = vi.mocked(fsPromises.stat);
        const real = stat.getMockImplementation()!;
        let pending = 0;
        let peak = 0;
        stat.mockImplementation((async (file: string) => {
            peak = Math.max(peak, ++pending);
            try {
                return await real(file);
            } finally {
                pending--;
            }
        }) as typeof fsPromises.stat);
        try {
            const images = await listImagesWithStats();

            expect(peak).toBe(32);
            expect(images.map(({ id, size }) => ({ id, size }))).toEqual(
                Array.from({ length: count }, (_, index) => index)
                    .sort((a, b) => dateOf(b).getTime() - dateOf(a).getTime())
                    .map((index) => ({ id: `image-${index}`, size: index + 1 }))
            );
        } finally {
            stat.mockImplementation(real);
        }
    });

    it('reads each file at each call, and lists a missing one with no size', async () => {
        await library();
        rmSync(path.join(IMAGES_DIR, '3.jpg'));
        const replaced = path.join(IMAGES_DIR, '4.jpg');
        const later = new Date(Date.UTC(2030, 0, 1));
        writeFileSync(replaced, 'replaced');
        utimesSync(replaced, later, later);

        const images = await listImagesWithStats();

        expect(images).toHaveLength(count);
        expect(images.find(({ id }) => id === 'image-3')).toMatchObject({
            size: 0,
            lastModified: expect.any(Date)
        });
        expect(images.find(({ id }) => id === 'image-4')).toMatchObject({
            size: 8,
            lastModified: later
        });
    });
});

describe('imageUrlsForIds', () => {
    it('loads only the requested image ids and skips the database when given none', async () => {
        const { successful } = await uploadImages([
            fileOf('first.jpg', jpegBytes('first')),
            fileOf('second.jpg', jpegBytes('second'))
        ]);
        const [first, second] = successful;

        const subset = imageUrlsForIds([first.imageId, null, undefined, first.imageId]);
        expect(subset.size).toBe(1);
        expect(subset.get(first.imageId)).toBe(`/uploads/wines/${first.filename}`);
        expect(subset.has(second.imageId)).toBe(false);

        const prepare = vi.spyOn(db.$client, 'prepare');
        try {
            expect(imageUrlsForIds([null, undefined])).toEqual(new Map());
            expect(prepare).not.toHaveBeenCalled();
        } finally {
            prepare.mockRestore();
        }
    });
});
