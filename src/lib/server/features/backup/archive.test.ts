import { spawn } from 'node:child_process';
import * as fs from 'node:fs';
import { chmodSync, existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import yauzl from 'yauzl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { openDatabase } from '#lib/server/db/connection.js';
import { db } from '#lib/server/db/index.js';
import { countries } from '#lib/server/db/schema.js';
import { setAppSetting } from '#lib/server/features/settings/repository.js';
import { DATA_DIR, DATABASE_PATH, IMAGES_DIR } from '#lib/server/paths.js';
import { extractZip, InvalidZipError } from '#lib/server/zip.js';
import { jpegBytes } from '../../../../test/image';
import { createBackupZip, writeZipWithImages } from './archive';
import { createManualExport } from './service';
import { getBackupSettings, runAutomaticBackup } from './scheduler';

// Wrapped so that a test can slow down the opening of the zip file.
vi.mock('node:fs', async (importOriginal) => {
    const actual = await importOriginal<typeof import('node:fs')>();
    return { ...actual, createWriteStream: vi.fn(actual.createWriteStream) };
});

const partialFiles = () => readdirSync(DATA_DIR).filter((name) => name.endsWith('.partial'));
const disk = {
    open: fs.open,
    write: fs.write,
    writev: fs.writev,
    close: fs.close,
    fsync: fs.fsync
};

/** An image the app cannot read: the archive fails on it. Returns a function that undoes it. */
function lockedImage(): () => void {
    const locked = path.join(IMAGES_DIR, 'locked.jpg');
    writeFileSync(locked, 'label bytes');
    chmodSync(locked, 0o000);
    return () => chmodSync(locked, 0o644);
}

describe('createBackupZip', () => {
    let unlock = () => {};
    afterEach(() => unlock());

    it('rejects a missing image after inventory without publishing or rotating anything', async () => {
        const image = path.join(IMAGES_DIR, 'removed.jpg');
        writeFileSync(image, jpegBytes('removed'));
        // Opening the output comes after the inventory but before Archiver stats the image.
        vi.mocked(fs.createWriteStream).mockImplementationOnce((file, options) => {
            rmSync(image);
            return vi.mocked(fs.createWriteStream).getMockImplementation()!(file, options);
        });
        const last = '2026-10-12T12:00:00.000Z';
        setAppSetting('last_auto_backup', last);
        setAppSetting('auto_backup_keep_count', '1');
        const previous = [
            'cellar-backup-auto-internal-old.zip',
            'cellar-export-auto-internal-old.zip'
        ];
        for (const name of previous) writeFileSync(path.join(DATA_DIR, name), 'previous');

        await expect(runAutomaticBackup('internal')).rejects.toThrow(/ENOENT/);

        expect(getBackupSettings().lastBackup).toBe(last);
        expect(
            readdirSync(DATA_DIR)
                .filter((name) => name.includes('-auto-'))
                .sort()
        ).toEqual(previous);
        expect(partialFiles()).toEqual([]);
    });

    it('removes its partial zip when the archive fails after the file was created', async () => {
        unlock = lockedImage();
        const zipPath = path.join(DATA_DIR, 'cellar-backup-unreadable-image.zip');

        await expect(createBackupZip(zipPath)).rejects.toThrow(/EACCES/);

        expect(existsSync(zipPath)).toBe(false);
        expect(partialFiles()).toEqual([]);
    });

    it('leaves no zip when the archive fails before the file is opened', async () => {
        unlock = lockedImage();
        // The file opens only after the archive has failed; Node still creates it then.
        vi.mocked(fs.createWriteStream).mockImplementationOnce((file, options) =>
            vi.mocked(fs.createWriteStream).getMockImplementation()!(file, {
                ...(typeof options === 'object' ? options : {}),
                fs: {
                    ...disk,
                    open: (...args: Parameters<typeof fs.open>) =>
                        setTimeout(() => fs.open(...args), 200)
                }
            })
        );
        const zipPath = path.join(DATA_DIR, 'cellar-backup-early-failure.zip');

        await expect(createBackupZip(zipPath)).rejects.toThrow(/EACCES/);

        // Past the delayed open, which creates the file if nothing removes it afterwards.
        await new Promise((resolve) => setTimeout(resolve, 400));
        expect(existsSync(zipPath)).toBe(false);
        expect(partialFiles()).toEqual([]);
    });

    it('rejects, instead of crashing the process, when the zip cannot be written', async () => {
        const zipPath = path.join(DATA_DIR, 'missing-folder', 'cellar-backup.zip');
        await expect(writeZipWithImages(zipPath, () => {})).rejects.toThrow(/ENOENT/);
    });
});

describe('writeZipWithImages', () => {
    it('never publishes or rotates a backup when the disk cannot flush the export', async () => {
        const last = '2026-10-12T12:00:00.000Z';
        setAppSetting('last_auto_backup', last);
        setAppSetting('auto_backup_keep_count', '1');
        for (const day of ['10', '11']) {
            for (const kind of ['backup', 'export']) {
                const name = `cellar-${kind}-auto-internal-2026-10-${day}T12-00-00-000.zip`;
                writeFileSync(path.join(DATA_DIR, name), 'previous');
            }
        }
        const automaticFiles = () =>
            readdirSync(DATA_DIR)
                .filter((name) => name.includes('-auto-'))
                .sort();
        const before = automaticFiles();
        const output = vi.mocked(fs.createWriteStream);
        const write = output.getMockImplementation()!;
        const fullDisk = {
            ...disk,
            fsync: (_: number, done: fs.NoParamCallback) => done(new Error('flush failed'))
        };
        output.mockImplementationOnce(write).mockImplementationOnce((file, options) =>
            write(file, {
                ...(typeof options === 'object' ? options : {}),
                fs: fullDisk
            })
        );

        await expect(runAutomaticBackup('internal')).rejects.toThrow('flush failed');
        expect(automaticFiles()).toEqual(before);
        expect(getBackupSettings().lastBackup).toBe(last);
    });

    it('keeps the first manual export when two requests name the same output', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        try {
            const [first, second] = await Promise.allSettled([
                createManualExport('same'),
                createManualExport('same')
            ]);
            expect(first.status).toBe('fulfilled');
            expect(second).toMatchObject({ status: 'rejected', reason: { code: 'EEXIST' } });
            expect(partialFiles()).toEqual([]);
            if (first.status === 'fulfilled') {
                const file = path.join(DATA_DIR, first.value.file.filename);
                const entries = await extractZip(file, path.join(DATA_DIR, 'same'), () => true);
                expect(entries.some((name) => name.endsWith('.json'))).toBe(true);
            }
        } finally {
            vi.useRealTimers();
        }
    });

    it('never overwrites an existing archive', async () => {
        const zipPath = path.join(DATA_DIR, 'cellar-backup-existing.zip');
        writeFileSync(zipPath, 'previous backup');

        await expect(createBackupZip(zipPath)).rejects.toThrow();
        expect(fs.readFileSync(zipPath, 'utf8')).toBe('previous backup');
        expect(partialFiles()).toEqual([]);
    });

    it('rejects a truncated zip instead of publishing it as too large to restore', async () => {
        const zipPath = path.join(DATA_DIR, 'cellar-backup-truncated.zip');
        vi.mocked(fs.createWriteStream).mockImplementationOnce((file, options) => {
            const output = vi.mocked(fs.createWriteStream).getMockImplementation()!(file, options);
            output.once('close', () => fs.truncateSync(file));
            return output;
        });

        await expect(createBackupZip(zipPath)).rejects.toBeInstanceOf(InvalidZipError);
        expect(existsSync(zipPath)).toBe(false);
        expect(partialFiles()).toEqual([]);
    });

    it('writes under a temporary name, and gives the backup its name once complete', async () => {
        const zipPath = path.join(DATA_DIR, 'cellar-backup-slow.zip');
        const content = new PassThrough();

        const writing = writeZipWithImages(zipPath, (archive) => {
            archive.append(content, { name: 'cellar.db' });
        });
        content.write('the first half');
        await new Promise((resolve) => setTimeout(resolve, 50));

        // As `docker stop` would find it: nothing under the backup's name.
        expect(existsSync(zipPath)).toBe(false);
        expect(partialFiles()).toEqual(['cellar-backup-slow.zip.partial']);

        content.end(' and the second half');
        await writing;
        expect(existsSync(zipPath)).toBe(true);
        expect(partialFiles()).toEqual([]);
    });

    it('stores compressed image formats unchanged and deflates the other entries', async () => {
        const zipPath = path.join(DATA_DIR, 'cellar-export-compression.zip');
        const photo = jpegBytes('label'.repeat(100));
        writeFileSync(path.join(IMAGES_DIR, 'label.JPEG'), photo);
        writeFileSync(path.join(IMAGES_DIR, 'notes.txt'), 'notes'.repeat(100));
        await writeZipWithImages(zipPath, (archive) => {
            archive.append('{}'.repeat(100), { name: 'cellar-export.json' });
        });

        const zip = await yauzl.openPromise(zipPath);
        const methods = new Map<string, number>();
        for await (const entry of zip.eachEntry())
            methods.set(entry.fileName, entry.compressionMethod);
        expect(methods.get('images/label.JPEG')).toBe(0);
        expect(methods.get('images/notes.txt')).toBe(8);
        expect(methods.get('cellar-export.json')).toBe(8);
        const dir = path.join(DATA_DIR, 'compression');
        await extractZip(zipPath, dir, () => true);
        expect(fs.readFileSync(path.join(dir, 'images/label.JPEG'))).toEqual(photo);
    });

    it('archives only the regular, visible files of the images folder', async () => {
        for (const name of readdirSync(IMAGES_DIR))
            rmSync(path.join(IMAGES_DIR, name), { force: true, recursive: true });
        writeFileSync(path.join(IMAGES_DIR, 'label.jpg'), 'label bytes');
        writeFileSync(path.join(IMAGES_DIR, '.DS_Store'), 'Finder data');
        mkdirSync(path.join(IMAGES_DIR, '@eaDir'));
        writeFileSync(path.join(IMAGES_DIR, '@eaDir', 'label.jpg'), 'NAS thumbnail');
        const zipPath = path.join(DATA_DIR, 'cellar-backup-images.zip');

        await createBackupZip(zipPath);

        const extracted = await extractZip(
            zipPath,
            path.join(DATA_DIR, 'images-backup'),
            () => true
        );
        expect(extracted.sort()).toEqual(['cellar.db', 'images/label.jpg']);
    });

    it('determines restorability without re-opening the written archive with yauzl', async () => {
        const open = vi.spyOn(yauzl, 'open');
        const zipPath = path.join(DATA_DIR, 'cellar-backup-no-rescan.zip');
        try {
            const restorable = await createBackupZip(zipPath);
            expect(restorable).toBe(true);
            expect(open).not.toHaveBeenCalled();
        } finally {
            open.mockRestore();
        }
    });

    it('writes compact JSON in exports and still includes images in manual exports', async () => {
        setAppSetting('auto_export_include_images', 'false');
        const photo = path.join(IMAGES_DIR, 'manual-export.jpg');
        writeFileSync(photo, jpegBytes('manual'));
        try {
            const { file } = await createManualExport('compact');
            const dir = path.join(DATA_DIR, 'compact-export');
            const entries = await extractZip(path.join(DATA_DIR, file.filename), dir, () => true);
            expect(entries).toContain('images/manual-export.jpg');
            const raw = fs.readFileSync(path.join(dir, 'cellar-export.json'), 'utf8');
            expect(raw).not.toContain('\n  ');
            expect(JSON.parse(raw)).toMatchObject({ version: '1.0', backupType: 'manual-export' });
        } finally {
            rmSync(photo, { force: true });
        }
    });
});

describe('createBackupZip while another program writes', () => {
    it('always holds a sound database', async () => {
        const now = new Date();
        await db
            .insert(countries)
            .values({ id: 'fr', name: 'France', createdAt: now, updatedAt: now });
        // Another process, so that its writes run while the backup reads, with large rows so that
        // SQLite's automatic checkpoint runs often.
        const writer = spawn(
            process.execPath,
            [
                '-e',
                `const db = new (require('better-sqlite3'))(process.argv[1]);
                db.pragma('busy_timeout = 5000');
                const insert = db.prepare("INSERT INTO countries (id, name, created_at, updated_at) VALUES (?, ?, 0, 0)");
                process.stdout.write('ready');
                for (let n = 0; ; n++) insert.run('c' + n, 'Country ' + n + ' '.repeat(2000));`,
                DATABASE_PATH
            ],
            { stdio: ['ignore', 'pipe', 'inherit'] }
        );
        try {
            await new Promise((resolve) => writer.stdout.once('data', resolve));
            let previousCount = 0;
            for (let index = 0; index < 5; index++) {
                const zipPath = path.join(DATA_DIR, `cellar-backup-busy-${index}.zip`);
                await createBackupZip(zipPath);

                const extractDir = path.join(DATA_DIR, `busy-${index}`);
                await extractZip(zipPath, extractDir, (name) => name === 'cellar.db');
                const { $client: copy } = openDatabase(path.join(extractDir, 'cellar.db'));
                expect(copy.pragma('integrity_check', { simple: true })).toBe('ok');
                const count = copy
                    .prepare('SELECT count(*) FROM countries')
                    .pluck()
                    .get() as number;
                copy.close();
                // Each backup holds the writes committed before it, while they keep coming.
                expect(count).toBeGreaterThan(previousCount);
                previousCount = count;
            }
        } finally {
            writer.kill();
        }
    }, 20_000);
});
