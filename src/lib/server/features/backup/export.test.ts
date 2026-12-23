import * as fs from 'node:fs';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { openDatabase } from '#lib/server/db/connection.js';
import { db } from '#lib/server/db/index.js';
import {
    producers,
    storageCases,
    storageContainers,
    wineBottles,
    wineDefinitions,
    wineImages,
    winePhotos,
    wishes
} from '#lib/server/db/schema.js';
import { DATA_DIR, DATABASE_PATH, IMAGES_DIR } from '#lib/server/paths.js';
import { insertImageRow, jpegBytes } from '../../../../test/image';
import { insertBottles, insertWineDefinition } from '../../../../test/wine';
import { EXPORT_TABLE_NAMES, EXPORT_TABLES, type ExportTableName } from './export';
import { importJson } from './json-import';
import { createManualExport, exportCsvTables } from './service';

vi.mock('node:fs', async (importOriginal) => {
    const actual = await importOriginal<typeof import('node:fs')>();
    return { ...actual, createWriteStream: vi.fn(actual.createWriteStream) };
});

const image = (name: string) => path.join(IMAGES_DIR, name);
async function photo(name: string) {
    await insertImageRow(name, name);
    writeFileSync(image(name), jpegBytes(name));
}
const rows = () =>
    Object.fromEntries(
        EXPORT_TABLE_NAMES.map((name) => [name, db.select().from(EXPORT_TABLES[name]).all()])
    );
const exportFiles = () => readdirSync(DATA_DIR).filter((name) => name.startsWith('cellar-export-'));

beforeEach(async () => {
    for (const name of [...EXPORT_TABLE_NAMES].reverse()) db.delete(EXPORT_TABLES[name]).run();
    for (const name of readdirSync(IMAGES_DIR)) fs.rmSync(image(name));
    for (const name of exportFiles()) fs.rmSync(path.join(DATA_DIR, name));

    await insertWineDefinition();
    for (const name of ['main.jpg', 'second.jpg', 'estate.jpg', 'wish.jpg']) await photo(name);
    db.insert(producers).values({ id: 'estate', name: 'Estate', imageId: 'estate.jpg' }).run();
    db.update(wineDefinitions).set({ imageId: 'main.jpg', producerId: 'estate' }).run();
    db.insert(winePhotos).values({ definitionId: 'margaux', imageId: 'second.jpg' }).run();
    db.insert(wishes).values({ text: 'Clos Rougeard', imageId: 'wish.jpg' }).run();
    await insertBottles('margaux', [
        { id: 'kept', notes: 'Gift, "special"\nsecond line 🍷' },
        { id: 'drunk later', vintage: 2015 }
    ]);
});

describe('a JSON export while the cellar is edited', () => {
    it('puts back the rows, their links and the images of the moment it started', async () => {
        const before = rows();

        const exporting = createManualExport('edited');
        // The rows are read, and the zip is still being written.
        expect(exportFiles()).toEqual([expect.stringMatching(/\.zip\.partial$/)]);
        db.update(wineDefinitions).set({ name: 'Renamed', imageId: null }).run();
        db.delete(wineBottles).where(eq(wineBottles.id, 'drunk later')).run();
        db.delete(winePhotos).run();
        await insertBottles('margaux', [{ id: 'bought later' }]);
        await photo('added.jpg');
        const { file, recordCount } = await exporting;

        expect(recordCount).toBe(Object.values(before).flat().length);
        expect(rows()).not.toEqual(before);
        for (const name of readdirSync(IMAGES_DIR)) fs.rmSync(image(name));
        const imported = await importJson({ filename: file.filename });
        expect(imported.imagesCopyFailed).toBe(false);
        expect(rows()).toEqual(before);
        // The photo added meanwhile is in neither the rows nor the images.
        const names = db.select().from(wineImages).all();
        expect(readdirSync(IMAGES_DIR).sort()).toEqual(names.map((row) => row.filename).sort());
        for (const name of readdirSync(IMAGES_DIR)) {
            expect(readFileSync(image(name))).toEqual(jpegBytes(name));
        }
    });

    it('fails and leaves no file when a photo is deleted before the zip holds it', async () => {
        const exporting = createManualExport('photo-deleted');
        fs.rmSync(image('main.jpg'));

        await expect(exporting).rejects.toMatchObject({ code: 'ENOENT' });
        expect(exportFiles()).toEqual([]);
    });

    it('leaves no file when the disk fills up midway, and the next export works', async () => {
        writeFileSync(image('main.jpg'), jpegBytes('x'.repeat(1_000_000)));
        const before = rows();
        const full = Object.assign(new Error('no space left on device'), { code: 'ENOSPC' });
        let written = 0;
        const write = ((
            fd: number,
            buffer: Buffer,
            ...rest: [number, number, null, () => void]
        ) => {
            written += buffer.length;
            if (written < 500_000) fs.write(fd, buffer, ...rest);
            else (rest[3] as (error: Error) => void)(full);
        }) as typeof fs.write;
        const disk = { open: fs.open, write, close: fs.close, fsync: fs.fsync };
        vi.mocked(fs.createWriteStream).mockImplementationOnce((file, options) =>
            vi.mocked(fs.createWriteStream).getMockImplementation()!(file, {
                ...(typeof options === 'object' ? options : {}),
                fs: disk
            })
        );

        await expect(createManualExport('full')).rejects.toBe(full);

        expect(written).toBeGreaterThan(500_000);
        expect(exportFiles()).toEqual([]);
        expect(rows()).toEqual(before);
        const { file } = await createManualExport('full');
        expect(existsSync(path.join(DATA_DIR, file.filename))).toBe(true);
    });
});

describe('a CSV export', () => {
    const linesOf = async (table: ExportTableName) => {
        const { files } = await exportCsvTables({ tables: [table], delimiter: ',' });
        return files[0].csv.replace('\uFEFF', '').trimEnd().split(/\r?\n/);
    };

    it.each<[ExportTableName, string]>([
        ['storageCases', 'name,capacity,position,containerName'],
        ['producers', 'name,countryName,regionName,website,contact,description,imageName'],
        [
            'wineDefinitions',
            'name,producer,appellationName,regionName,classificationName,typeName,colorName,' +
                'rating,website,description,imageName,grapeVarieties,targetQuantity'
        ],
        [
            'wineBottles',
            'wineName,producer,appellationName,classificationName,typeName,colorName,' +
                'vintage,optimum,drinkFrom,drinkBefore,originName,formatName,barcode,' +
                'purchasePrice,purchaseDate,currentValue,currentValueDate,' +
                'containerName,storageCaseName,notes,availability,consumedDate'
        ]
    ])(
        'gives the columns of %s in the same order as ever, without the ids',
        async (table, columns) => {
            db.insert(storageContainers).values({ id: 'rack', name: 'Rack' }).run();
            db.insert(storageCases)
                .values({ id: 'a', name: 'A', capacity: 6, containerId: 'rack' })
                .run();

            expect((await linesOf(table))[0]).toBe(columns);
        }
    );

    it('keeps the rows that refer to nothing', async () => {
        db.insert(producers).values({ id: 'bare', name: 'Bare' }).run();
        db.update(wineDefinitions).set({ imageId: null, producerId: null }).run();

        expect((await linesOf('producers')).slice(1).toSorted()).toEqual([
            'Bare,,,,,,',
            'Estate,,,,,,estate.jpg'
        ]);
        expect((await linesOf('wineDefinitions')).slice(1)).toEqual([
            'Château Margaux,,Margaux,Bordeaux,,Still,Red,,,,,,'
        ]);
    });
});

describe('an export while another program writes', () => {
    /** Runs `read` while a second connection adds a wine and its bottle, just before the bottles are read. */
    async function withLateWine<T>(read: () => T | Promise<T>): Promise<T> {
        const { $client: other } = openDatabase(DATABASE_PATH);
        const prepare = db.$client.prepare.bind(db.$client);
        let added = false;
        const spy = vi.spyOn(db.$client, 'prepare').mockImplementation((source) => {
            if (!added && source.includes('from "wine_bottles"')) {
                added = true;
                other.exec(`
                    INSERT INTO wine_definitions (id, name, appellation_id, type_id, color_id, created_at, updated_at)
                    SELECT 'late', 'Late', appellation_id, type_id, color_id, 0, 0 FROM wine_definitions;
                    INSERT INTO wine_bottles (id, definition_id, format_id, created_at, updated_at)
                    VALUES ('late', 'late', 'bottle', 0, 0);`);
            }
            return prepare(source);
        });
        try {
            return await read();
        } finally {
            spy.mockRestore();
            other.close();
            // The export did not block the other program.
            expect(db.select().from(wineBottles).all()).toHaveLength(3);
        }
    }

    it('holds neither the wine nor its bottle in a JSON export', async () => {
        const before = rows();
        const { file } = await withLateWine(() => createManualExport('late'));
        await importJson({ filename: file.filename });
        expect(rows()).toEqual(before);
    });

    it('holds neither the wine nor its bottle in the CSV files', async () => {
        const tables: ExportTableName[] = ['wineDefinitions', 'wineBottles'];
        const { files } = await withLateWine(() => exportCsvTables({ tables, delimiter: ',' }));
        expect(files.map(({ recordCount }) => recordCount)).toEqual([1, 2]);
        expect(files.map(({ csv }) => csv).join('\n')).not.toContain('Late');
    });
});
