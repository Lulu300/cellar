import {
    chmodSync,
    closeSync,
    mkdirSync,
    openSync,
    readdirSync,
    readFileSync,
    renameSync,
    rmSync,
    statSync,
    symlinkSync,
    truncateSync,
    utimesSync,
    writeFileSync
} from 'node:fs';
import * as fsPromises from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '#lib/server/db/index.js';
import { wineImages } from '#lib/server/db/schema.js';
import { createManualBackup } from '#lib/server/features/backup/service.js';
import { deleteImages } from '#lib/server/features/images/service.js';
import { DATA_DIR, IMAGES_DIR } from '#lib/server/paths.js';
import { MAX_WINE_IMAGE_BYTES } from '#lib/shared/images.js';
import { fakeEvent } from '../../../../test/event';
import { GPS_MARK, insertImageRow, photoWithPlace } from '../../../../test/image';
import { expectOpenApiSuccess } from '../../../../test/openapi';
import { GET as getThumbnail } from '../../../uploads/thumbs/[name]/+server';
import { POST } from './+server';

vi.mock('node:fs', async (importOriginal) => {
    const real = await importOriginal<typeof import('node:fs')>();
    return { ...real, renameSync: vi.fn(real.renameSync) };
});

// The real calls, during which some tests change the images.
vi.mock('node:fs/promises', async (importOriginal) => {
    const real = await importOriginal<typeof import('node:fs/promises')>();
    return { ...real, utimes: vi.fn(real.utimes), writeFile: vi.fn(real.writeFile) };
});

const post = (body: unknown = {}) =>
    POST(
        fakeEvent<Parameters<typeof POST>[0]>({
            method: 'POST',
            path: '/api/admin/clean-images',
            routeId: '/api/admin/clean-images',
            body
        })
    );
const clean = async (body?: unknown) => (await post(body)).json();
const file = (name: string) => path.join(IMAGES_DIR, name);
const hasPlace = (name: string) => readFileSync(file(name)).includes(GPS_MARK);
const old = new Date('2024-05-01T10:00:00Z');

describe('POST /api/admin/clean-images', () => {
    let photo: Buffer;

    beforeEach(async () => {
        db.delete(wineImages).run();
        rmSync(IMAGES_DIR, { recursive: true, force: true });
        mkdirSync(IMAGES_DIR, { recursive: true });
        photo = await photoWithPlace();
        // The files of the tests were written long ago
        vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 120_000 });
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    async function store(name: string, bytes = photo) {
        await insertImageRow(name, name);
        writeFileSync(file(name), bytes);
        utimesSync(file(name), old, old);
    }

    it('removes the place of a stored photo, whose picture and date stay', async () => {
        await store('label.jpg');
        // Without a row, yet served and backed up
        writeFileSync(file('stray.jpg'), photo);

        const response = await post();

        expectOpenApiSuccess('POST', '/api/admin/clean-images', response, 200);
        expect(await response.json()).toEqual({
            cleaned: 2,
            left: [],
            processed: 2,
            total: 2,
            next: null
        });
        expect(hasPlace('label.jpg')).toBe(false);
        expect(hasPlace('stray.jpg')).toBe(false);
        expect(statSync(file('label.jpg')).mtime).toEqual(old);
        const pixels = (bytes: Buffer) => sharp(bytes).raw().toBuffer();
        expect(await pixels(readFileSync(file('label.jpg')))).toEqual(await pixels(photo));
        expect(readdirSync(IMAGES_DIR).sort()).toEqual(['label.jpg', 'stray.jpg']);
    });

    it('leaves a clean photo untouched, the second time too', async () => {
        await store('label.jpg');
        await clean();
        const { ino, ctimeMs } = statSync(file('label.jpg'));

        expect(await clean()).toMatchObject({ cleaned: 0, left: [], processed: 1 });
        expect(statSync(file('label.jpg'))).toMatchObject({ ino, ctimeMs });
    });

    it('cleans 20 images per request, from the one after `after`', async () => {
        const names = Array.from(
            { length: 21 },
            (_, i) => `photo-${String(i).padStart(2, '0')}.jpg`
        );
        for (const name of names) writeFileSync(file(name), photo);

        const first = await clean();
        expect(first).toMatchObject({ cleaned: 20, processed: 20, total: 21, next: names[19] });
        expect(names.filter(hasPlace)).toEqual([names[20]]);

        // Deleted between the two requests
        rmSync(file(names[19]));
        expect(await clean({ after: first.next })).toMatchObject({
            cleaned: 1,
            processed: 20,
            total: 20,
            next: null
        });
        expect(names.filter((name) => name !== names[19]).filter(hasPlace)).toEqual([]);
    });

    it('answers for an empty folder, and refuses a cursor that is not a text', async () => {
        expect(await clean()).toEqual({ cleaned: 0, left: [], processed: 0, total: 0, next: null });
        expect((await post({ after: 3 })).status).toBe(422);
    });

    it('names the images that it could not clean, and cleans the others', async () => {
        writeFileSync(file('a-damaged.jpg'), photo.subarray(0, 30));
        writeFileSync(file('b-large.jpg'), photo);
        truncateSync(file('b-large.jpg'), MAX_WINE_IMAGE_BYTES + 1);
        writeFileSync(file('c-full-disk.jpg'), photo);
        writeFileSync(file('d-good.jpg'), photo);
        writeFileSync(file('e-phone.heic'), 'another format');
        vi.spyOn(console, 'error').mockImplementation(() => {});
        vi.mocked(fsPromises.writeFile).mockRejectedValueOnce(
            Object.assign(new Error('no space left on device'), { code: 'ENOSPC' })
        );

        expect(await clean()).toMatchObject({
            cleaned: 1,
            left: [
                { filename: 'a-damaged.jpg', reason: 'damaged' },
                { filename: 'b-large.jpg', reason: 'too_large' },
                { filename: 'c-full-disk.jpg', reason: 'error' },
                { filename: 'e-phone.heic', reason: 'unsupported' }
            ]
        });
        expect(readFileSync(file('c-full-disk.jpg'))).toEqual(photo);
        expect(hasPlace('d-good.jpg')).toBe(false);
        expect(readdirSync(IMAGES_DIR)).toHaveLength(5);
    });

    it('leaves a photo that may still be being copied, whatever its date, for a later try', async () => {
        await store('label.jpg');
        vi.useRealTimers();

        expect(await clean()).toMatchObject({
            cleaned: 0,
            left: [{ filename: 'label.jpg', reason: 'changing' }]
        });
        expect(readFileSync(file('label.jpg'))).toEqual(photo);
    });

    it('puts a photo back when the disk loses it while it is replaced', async () => {
        await store('label.jpg');
        vi.spyOn(console, 'error').mockImplementation(() => {});
        // As a network share that deletes the target first
        vi.mocked(renameSync).mockImplementationOnce((_from, to) => {
            rmSync(to);
            throw new Error('access denied');
        });

        expect(await clean()).toMatchObject({
            cleaned: 0,
            left: [{ filename: 'label.jpg', reason: 'error' }]
        });
        expect(readFileSync(file('label.jpg'))).toEqual(photo);
    });

    it('keeps the rights of the file, and drops the video that follows the picture', async () => {
        await store('label.jpg', Buffer.concat([photo, Buffer.from('short video')]));
        chmodSync(file('label.jpg'), 0o664);

        await clean();

        expect(statSync(file('label.jpg')).mode & 0o777).toBe(0o664);
        expect(readFileSync(file('label.jpg')).includes('short video')).toBe(false);
    });

    it('never follows a link out of the folder', async () => {
        const outside = path.join(DATA_DIR, 'outside.jpg');
        writeFileSync(outside, photo);
        symlinkSync(outside, file('link.jpg'));

        expect(await clean()).toMatchObject({ cleaned: 0, total: 0 });
        expect(readFileSync(outside)).toEqual(photo);
    });

    it.each([
        ['bring back a photo deleted', () => deleteImages(['label.jpg'], true), undefined, []],
        [
            'undo a photo replaced',
            async () => writeFileSync(file('label.jpg'), 'another photo'),
            'another photo',
            [{ filename: 'label.jpg', reason: 'changing' }]
        ]
    ])('does not %s while it is cleaned', async (_case, change, expected, left) => {
        await store('label.jpg');
        vi.mocked(fsPromises.utimes).mockImplementationOnce(change);

        expect(await clean()).toMatchObject({ cleaned: 0, left });
        expect(readdirSync(IMAGES_DIR)).toEqual(expected ? ['label.jpg'] : []);
        if (expected) expect(readFileSync(file('label.jpg'), 'utf8')).toBe(expected);
    });

    it('changes neither the file open by a reader nor the result of a backup under way', async () => {
        await store('label.jpg');
        const reader = openSync(file('label.jpg'), 'r');
        try {
            const [backup] = await Promise.all([createManualBackup(undefined), clean()]);
            expect(readFileSync(reader)).toEqual(photo);
            expect(backup.restorable).toBe(true);
        } finally {
            closeSync(reader);
        }
        expect(hasPlace('label.jpg')).toBe(false);
    });

    it('keeps the thumbnail of a photo, rather than make it again', async () => {
        await store('label.jpg');
        const thumbs = () =>
            readdirSync(file('.thumbs')).map((name) => {
                const { ino } = statSync(path.join(file('.thumbs'), name));
                return { name, ino };
            });
        const view = () =>
            getThumbnail(
                fakeEvent<Parameters<typeof getThumbnail>[0]>({
                    path: '/uploads/thumbs/label.jpg',
                    routeId: '/uploads/thumbs/[name]',
                    params: { name: 'label.jpg' }
                })
            );
        expect((await view()).headers.get('Content-Type')).toBe('image/webp');
        const [before] = thumbs();

        await clean();
        expect((await view()).headers.get('Content-Type')).toBe('image/webp');

        expect(thumbs()).toEqual([
            { name: expect.not.stringMatching(before.name), ino: before.ino }
        ]);
    });
});
