import { chmodSync, existsSync, mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { DATA_DIR, DATABASE_PATH } from '#lib/server/paths.js';
import { listBackups } from './files';
import { removeLeftoverFiles } from './leftovers';

const file = (name: string) => path.join(DATA_DIR, name);

describe('removeLeftoverFiles', () => {
    it.each(['cron', 'internal'])(
        'rolls back just the interrupted %s pair across restarts',
        (source) => {
            const suffix = `auto-${source}-2026-10-12T10-00-00-000.zip`;
            const pending = file(`cellar-backup-${suffix}.partial`);
            const published = file(`cellar-export-${suffix}`);
            const keep = [
                'cellar-export-auto-cron-2026-10-11T10-00-00-000.zip',
                'cellar-backup-auto-cron-2026-10-11T10-00-00-000.zip',
                'cellar-export-auto-internal-2026-10-10T10-00-00-000.zip',
                'cellar-export-auto-2025-01-01T10-00.zip',
                'cellar-export-manual.zip'
            ].map(file);
            for (const name of [pending, published, ...keep]) writeFileSync(name, 'zip');
            // A leftover next to a finished pair, or a name outside the scheduler's namespace.
            writeFileSync(`${keep[1]}.partial`, 'stale');
            writeFileSync(file('cellar-backup-manual.zip.partial'), 'temporary');

            removeLeftoverFiles();
            removeLeftoverFiles();

            expect([pending, published].filter(existsSync)).toEqual([]);
            expect(keep.filter(existsSync)).toEqual(keep);
        }
    );

    it('keeps the export when the final backup name is a symlink', () => {
        const suffix = 'auto-internal-2026-10-13T10-00-00-000.zip';
        const backup = file(`cellar-backup-${suffix}`);
        const exported = file(`cellar-export-${suffix}`);
        writeFileSync(file('archived.zip'), 'backup');
        symlinkSync(file('archived.zip'), backup);
        writeFileSync(exported, 'export');
        writeFileSync(`${backup}.partial`, 'stale');

        removeLeftoverFiles();

        expect(existsSync(exported)).toBe(true);
        expect(existsSync(backup)).toBe(true);
        expect(existsSync(`${backup}.partial`)).toBe(false);
    });

    it('keeps an interrupted pair out of retention and retries a failed rollback on restart', async () => {
        const suffix = 'auto-internal-2026-12-01T10-00-00-000.zip';
        const pending = file(`cellar-backup-${suffix}.partial`);
        const published = `cellar-export-${suffix}`;
        writeFileSync(pending, 'backup');
        writeFileSync(file(published), 'export');
        const error = vi.spyOn(console, 'error').mockImplementation(() => {});
        chmodSync(DATA_DIR, 0o555);
        try {
            removeLeftoverFiles();
        } finally {
            chmodSync(DATA_DIR, 0o755);
            error.mockRestore();
        }
        expect(existsSync(pending)).toBe(true);
        expect((await listBackups()).map(({ filename }) => filename)).not.toContain(published);

        removeLeftoverFiles();
        expect(existsSync(pending)).toBe(false);
        expect(existsSync(file(published))).toBe(false);
    });

    it('removes what a stop left of backups, restores and imports, and nothing else', () => {
        const leftovers = [
            'cellar-backup-stopped.zip.partial',
            'cellar-backup-stopped.zip.db.partial',
            'cellar-export-stopped.zip.partial',
            'cellar-backup-stopped.zip.db.partial-journal',
            // A restore: the uploaded zip, and the folder it was extracted to.
            'temp-restore-2026-10-23T10-00-00-000.zip',
            'temp-extract-2026-10-23T10-00-00-000/',
            // A JSON import, and an import of images.
            'temp-import-2026-10-23T10-00-00-000.zip',
            'temp-extract-import-2026-10-23T10-00-00-000/',
            'temp-zip-import-1792768000000.zip',
            'temp-zip-import-1792768000000/',
            // The zip of a download of images.
            'temp-images-0b7e3c52-4f1a-4c8e-9a51-2d6f0e8b9c11.zip'
        ].map(file);
        const others = [
            'notes.partial',
            'odd.partial/',
            'temp-notes.txt',
            'cellar-backup-x.zip'
        ].map(file);
        for (const name of [...leftovers, ...others]) {
            if (name.endsWith('/')) mkdirSync(path.join(name, 'images'), { recursive: true });
            else writeFileSync(name, 'content');
        }
        // The copy of a restored database, staged next to the live one, and its WAL files.
        const staged = ['', '-wal', '-shm'].map((suffix) => `${DATABASE_PATH}.restore${suffix}`);
        for (const name of staged) writeFileSync(name, 'staged database');

        expect(() => removeLeftoverFiles()).not.toThrow();

        expect([...leftovers, ...staged].filter((name) => existsSync(name))).toEqual([]);
        expect(others.filter((name) => !existsSync(name))).toEqual([]);
    });

    it('logs a file it cannot remove, and goes on', () => {
        writeFileSync(file('cellar-backup-locked.zip.partial'), 'the start of a zip');
        const error = vi.spyOn(console, 'error').mockImplementation(() => {});
        chmodSync(DATA_DIR, 0o555);
        try {
            expect(() => removeLeftoverFiles()).not.toThrow();
        } finally {
            chmodSync(DATA_DIR, 0o755);
        }

        expect(error).toHaveBeenCalledWith(
            expect.stringContaining('cellar-backup-locked.zip.partial'),
            expect.objectContaining({ code: 'EACCES' })
        );
        error.mockRestore();
    });
});
