import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '#lib/server/db/index.js';
import {
    producers,
    wineDefinitions,
    wineImages,
    winePhotos,
    wishes
} from '#lib/server/db/schema.js';
import { DATA_DIR, IMAGES_DIR } from '#lib/server/paths.js';
import { extractZip } from '#lib/server/zip.js';
import { failWrites } from '../../../../test/failing-write';
import { GPS_MARK, insertImageRow, jpegBytes, photoWithPlace } from '../../../../test/image';
import { insertWineDefinition } from '../../../../test/wine';
import { importJson } from './json-import';
import { createManualExport } from './service';

const file = (name: string) => path.join(IMAGES_DIR, name);
async function photo(name: string) {
    await insertImageRow(name, name);
    writeFileSync(file(name), jpegBytes(name));
}

async function exportFile() {
    const { file } = await createManualExport(undefined);
    return { filename: file.filename };
}

describe('image cleanup after a JSON import', () => {
    beforeEach(() => {
        db.delete(wineImages).run();
        for (const name of readdirSync(IMAGES_DIR)) rmSync(file(name), { recursive: true });
    });

    it('preserves old files if the imported rows are rolled back', async () => {
        await photo('new.jpg');
        const source = await exportFile();
        await photo('old.jpg');
        failWrites('INSERT', 'wine_images', '1');
        await expect(importJson(source)).rejects.toThrow();
        expect(readFileSync(file('old.jpg'))).toEqual(jpegBytes('old.jpg'));
    });

    it('copies a photo of the export without its place', async () => {
        await photo('place.jpg');
        writeFileSync(file('place.jpg'), await photoWithPlace());
        await importJson(await exportFile());
        expect(readFileSync(file('place.jpg')).includes(GPS_MARK)).toBe(false);
    });

    it('preserves old files if an entry is skipped during the copy', async () => {
        await photo('invalid.jpg');
        writeFileSync(file('invalid.jpg'), 'not an image');
        const source = await exportFile();
        await photo('old.jpg');
        await importJson(source);
        expect(existsSync(file('old.jpg'))).toBe(true);
    });

    it('keeps recoverable files on copy failure', async () => {
        await photo('new.jpg');
        const source = await exportFile();
        rmSync(file('new.jpg'));
        mkdirSync(file('new.jpg'));
        await photo('old.jpg');

        expect((await importJson(source)).imagesCopyFailed).toBe(true);
        expect(readFileSync(file('old.jpg'))).toEqual(jpegBytes('old.jpg'));
    });

    it('leaves old photos alone when the export lacks an image it names', async () => {
        await insertImageRow('missing', 'missing.jpg');
        const source = await exportFile();
        await photo('old.jpg');
        await importJson(source);
        expect(existsSync(file('old.jpg'))).toBe(true);
    });

    it('preserves a photo whose case changed, even on a case-insensitive disk', async () => {
        await photo('Label.jpg');
        const source = await exportFile();
        rmSync(file('Label.jpg'));
        db.delete(wineImages).run();
        await photo('label.jpg');
        await importJson(source);
        expect(readFileSync(file('Label.jpg'))).toEqual(jpegBytes('Label.jpg'));
        expect(existsSync(file('label.jpg'))).toBe(true);
    });

    it('removes only obsolete catalogued photos, keeping unrelated files and all shared images', async () => {
        await insertWineDefinition();
        for (const name of ['main.jpg', 'second.jpg', 'producer.jpg', 'wish.jpg'])
            await photo(name);
        db.update(wineDefinitions).set({ imageId: 'main.jpg' }).run();
        db.insert(winePhotos).values({ definitionId: 'margaux', imageId: 'second.jpg' }).run();
        db.insert(producers).values({ name: 'Estate', imageId: 'producer.jpg' }).run();
        db.insert(wishes).values({ text: 'Wish', imageId: 'wish.jpg' }).run();
        const source = await exportFile();

        await photo('old.jpg');
        writeFileSync(file('foreign.jpg'), jpegBytes('foreign'));
        await insertImageRow('stale', 'notes.txt');
        writeFileSync(file('notes.txt'), 'notes');
        const result = await importJson(source);

        expect(readdirSync(IMAGES_DIR).sort()).toEqual([
            'foreign.jpg',
            'main.jpg',
            'notes.txt',
            'producer.jpg',
            'second.jpg',
            'wish.jpg'
        ]);
        const saved = path.join(DATA_DIR, 'saved');
        await extractZip(path.join(DATA_DIR, result.backup), saved, () => true);
        expect(readFileSync(path.join(saved, 'images/old.jpg'))).toEqual(jpegBytes('old.jpg'));
    });
});
