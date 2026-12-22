import { chmodSync, fsyncSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '#lib/server/db/index.js';
import { appSettings } from '#lib/server/db/schema.js';
import { getAppSetting, setAppSetting } from '#lib/server/features/settings/repository.js';
import { DATA_DIR, IMAGES_DIR } from '#lib/server/paths.js';
import { holdWrites } from '#lib/server/write-gate.js';
import { extractZip } from '#lib/server/zip.js';
import { fakeEvent } from '../../../../test/event';
import { PUT } from '../../../../routes/api/admin/backup-settings/+server';
import { createExportZip } from './export';
import { createBackupZip } from './archive';
import { getBackupSettings, reschedule, runAutomaticBackup } from './scheduler';

vi.mock('./export', async (importOriginal) => {
    const module = await importOriginal<typeof import('./export')>();
    return { ...module, createExportZip: vi.fn(module.createExportZip) };
});

vi.mock('./archive', async (importOriginal) => {
    const module = await importOriginal<typeof import('./archive')>();
    return { ...module, createBackupZip: vi.fn(module.createBackupZip) };
});

vi.mock('#lib/server/features/settings/repository.js', async (importOriginal) => {
    const module =
        await importOriginal<typeof import('#lib/server/features/settings/repository.js')>();
    return { ...module, getAppSetting: vi.fn(module.getAppSetting) };
});

vi.mock('node:fs', async (importOriginal) => {
    const actual = await importOriginal<typeof import('node:fs')>();
    return { ...actual, fsyncSync: vi.fn(actual.fsyncSync) };
});

const HOUR = 60 * 60 * 1000;

const automaticFiles = () =>
    readdirSync(DATA_DIR).filter((name) => /^cellar-(backup|export)-auto-internal-/.test(name));

/** Saves the settings through the route, as the admin page does. */
async function saveSettings(settings: { enabled: boolean; intervalHours: number; mode?: string }) {
    const response = await PUT(
        fakeEvent<Parameters<typeof PUT>[0]>({
            method: 'PUT',
            path: '/api/admin/backup-settings',
            routeId: '/api/admin/backup-settings',
            body: {
                autoBackupEnabled: settings.enabled,
                autoBackupInterval: settings.intervalHours,
                autoBackupKeepCount: 7,
                autoBackupMode: settings.mode ?? 'internal'
            }
        })
    );
    expect(response.status).toBe(200);
}

/** How many times the scheduler planned a backup: it does once a backup has ended. */
const plannedBackups = () =>
    vi.mocked(console.log).mock.calls.filter(([message]) => /Next automatic backup/.test(message))
        .length;

/** Moves the clock by `ms`, then waits for the backup due by then to end and the next one to be planned. */
async function runDueBackup(ms = 0) {
    const planned = plannedBackups();
    await vi.advanceTimersByTimeAsync(ms);
    await vi.waitFor(() => expect(plannedBackups()).toBeGreaterThan(planned), { timeout: 5000 });
}

beforeEach(async () => {
    vi.clearAllMocks();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    vi.setSystemTime(new Date('2026-10-12T12:00:00.000Z'));
    vi.spyOn(console, 'log').mockImplementation(() => {});
    for (const name of automaticFiles()) rmSync(path.join(DATA_DIR, name));
    setAppSetting('auto_backup_enabled', 'false');
});

afterEach(async () => {
    setAppSetting('auto_backup_enabled', 'false');
    reschedule();
    vi.useRealTimers();
    vi.restoreAllMocks();
});

describe('the automatic backup scheduler', () => {
    it('applies a new interval at once, without a restart', async () => {
        setAppSetting('last_auto_backup', new Date(Date.now() - 3 * HOUR).toISOString());
        await saveSettings({ enabled: true, intervalHours: 24 });
        await vi.advanceTimersByTimeAsync(HOUR);
        expect(automaticFiles()).toEqual([]);

        // The last backup is 4 hours old: with a 2-hour interval, the next one is overdue.
        const savedAt = Date.now();
        await saveSettings({ enabled: true, intervalHours: 2 });
        await runDueBackup();

        expect(automaticFiles()).toHaveLength(2);
        const lastBackup = Date.parse(getBackupSettings().lastBackup);
        expect(lastBackup).toBeGreaterThanOrEqual(savedAt);
        // Then every 2 hours.
        await vi.advanceTimersByTimeAsync(lastBackup + 2 * HOUR - 1 - Date.now());
        expect(automaticFiles()).toHaveLength(2);
        await runDueBackup(1);
        expect(automaticFiles()).toHaveLength(4);
    });

    it('stops backing up as soon as backups are disabled or left to a cron job', async () => {
        setAppSetting('last_auto_backup', new Date(Date.now() - HOUR).toISOString());
        await saveSettings({ enabled: true, intervalHours: 2 });

        await saveSettings({ enabled: true, intervalHours: 2, mode: 'cron' });
        await vi.advanceTimersByTimeAsync(3 * HOUR);
        await saveSettings({ enabled: false, intervalHours: 2 });
        await vi.advanceTimersByTimeAsync(3 * HOUR);

        expect(automaticFiles()).toEqual([]);
    });

    it('holds off replacement until the automatic export has finished', async () => {
        const finish = Promise.withResolvers<void>();
        const { createExportZip: actual } =
            await vi.importActual<typeof import('./export')>('./export');
        vi.mocked(createExportZip).mockImplementationOnce(async (...args) => {
            await finish.promise;
            return actual(...args);
        });
        setAppSetting('last_auto_backup', '');
        await saveSettings({ enabled: true, intervalHours: 1 });
        await vi.advanceTimersByTimeAsync(HOUR);
        await vi.waitFor(() => expect(createExportZip).toHaveBeenCalled());
        const replacement = vi.fn(async () =>
            automaticFiles().filter((name) => name.endsWith('.zip'))
        );
        const replacing = holdWrites(replacement);
        const startedEarly = replacement.mock.calls.length;
        finish.resolve();
        const files = await replacing;
        await vi.waitFor(() => expect(plannedBackups()).toBe(2));
        expect(startedEarly).toBe(0);
        expect(files).toHaveLength(2);
    });

    it('retries a first backup due during replacement without spinning or waiting a full interval', async () => {
        setAppSetting('last_auto_backup', '');
        await saveSettings({ enabled: true, intervalHours: 1 });
        await holdWrites(async () => {
            await vi.advanceTimersByTimeAsync(HOUR + 9_999);
            expect(plannedBackups()).toBe(2);
            expect(createBackupZip).not.toHaveBeenCalled();
            expect(getBackupSettings().lastBackup).toBe('');
        });
        await runDueBackup(1);
        expect(automaticFiles()).toHaveLength(2);
    });

    it('does not disturb a backup already running for the same timestamp', async () => {
        const results = await Promise.allSettled([
            runAutomaticBackup('cron'),
            runAutomaticBackup('cron')
        ]);
        expect(results.map(({ status }) => status)).toEqual(['fulfilled', 'rejected']);
    });

    it('keeps the previous pair and timestamp without accumulating single backups on repeated export failures', async () => {
        setAppSetting('auto_backup_keep_count', '1');
        await runAutomaticBackup('internal');
        const previous = automaticFiles();
        const last = getBackupSettings().lastBackup;
        // A second trigger in the same millisecond must not replace the good pair.
        await expect(runAutomaticBackup('internal')).rejects.toThrow('already exists');
        for (let attempt = 0; attempt < 2; attempt++) {
            await vi.advanceTimersByTimeAsync(HOUR);
            vi.mocked(createExportZip).mockRejectedValueOnce(new Error('disk full'));
            await expect(runAutomaticBackup('internal')).rejects.toThrow('disk full');
        }
        expect(automaticFiles()).toEqual(previous);
        expect(getBackupSettings().lastBackup).toBe(last);
    });

    it('removes only the new export if the final backup rename fails', async () => {
        await runAutomaticBackup('internal');
        const previous = automaticFiles();
        const last = getBackupSettings().lastBackup;
        await vi.advanceTimersByTimeAsync(HOUR);
        const { createBackupZip: actual } =
            await vi.importActual<typeof import('./archive')>('./archive');
        vi.mocked(createBackupZip).mockImplementationOnce(async (pending) => {
            const restorable = await actual(pending);
            // The final rename will fail because the staged file has disappeared.
            rmSync(pending);
            return restorable;
        });

        await expect(runAutomaticBackup('internal')).rejects.toThrow(/ENOENT/);
        expect(automaticFiles()).toEqual(previous);
        expect(getBackupSettings().lastBackup).toBe(last);
    });

    it('never overwrites a backup that appears while the export is being written', async () => {
        const last = getBackupSettings().lastBackup;
        const { createExportZip: actual } =
            await vi.importActual<typeof import('./export')>('./export');
        const backup = path.join(
            DATA_DIR,
            'cellar-backup-auto-internal-2026-10-12T12-00-00-000.zip'
        );
        vi.mocked(createExportZip).mockImplementationOnce(async (...args) => {
            writeFileSync(backup, 'previous backup');
            return actual(...args);
        });
        await expect(runAutomaticBackup('internal')).rejects.toThrow('already exists');
        expect(automaticFiles()).toEqual([path.basename(backup)]);
        expect(readFileSync(backup, 'utf8')).toBe('previous backup');
        expect(getBackupSettings().lastBackup).toBe(last);
    });

    it('warns when the volume cannot sync directories and still writes both archives', async () => {
        const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
        vi.mocked(fsyncSync).mockImplementationOnce(() => {
            throw Object.assign(new Error('unsupported'), { code: 'EINVAL' });
        });
        await runAutomaticBackup('internal');
        expect(warning).toHaveBeenCalledWith(expect.stringContaining('power loss'));
        expect(automaticFiles()).toHaveLength(2);
    });

    it('preserves both pairs and skips retention when the final directory sync fails', async () => {
        setAppSetting('auto_backup_keep_count', '1');
        await runAutomaticBackup('internal');
        const last = getBackupSettings().lastBackup;
        await vi.advanceTimersByTimeAsync(HOUR);
        const sync = vi.mocked(fsyncSync);
        const actual = sync.getMockImplementation()!;
        sync.mockImplementationOnce(actual)
            .mockImplementationOnce(actual)
            .mockImplementationOnce(() => {
                throw Object.assign(new Error('disk error'), { code: 'EIO' });
            });
        await expect(runAutomaticBackup('internal')).rejects.toThrow('disk error');
        expect(getBackupSettings().lastBackup).toBe(last);
        expect(automaticFiles().filter((file) => file.endsWith('.zip'))).toHaveLength(4);
    });

    it('waits one interval after a failed backup instead of trying again at once', async () => {
        const locked = path.join(IMAGES_DIR, 'locked.jpg');
        writeFileSync(locked, 'label bytes');
        chmodSync(locked, 0o000);
        const error = vi.spyOn(console, 'error').mockImplementation(() => {});
        try {
            setAppSetting('last_auto_backup', '');
            await saveSettings({ enabled: true, intervalHours: 1 });
            await runDueBackup(HOUR);
            expect(error).toHaveBeenCalledTimes(1);

            await vi.advanceTimersByTimeAsync(HOUR / 2);
            expect(error).toHaveBeenCalledTimes(1);
        } finally {
            rmSync(locked);
        }
        await runDueBackup(HOUR / 2);
        expect(automaticFiles()).toHaveLength(2);
    });

    // The rejection went unhandled, which stops Node, and the server with it.
    it('plans the next backup later when the settings cannot be read after one', async () => {
        setAppSetting('last_auto_backup', '');
        await saveSettings({ enabled: true, intervalHours: 1 });
        const error = vi.spyOn(console, 'error').mockImplementation(() => {});
        vi.mocked(createBackupZip).mockImplementationOnce(async () => {
            vi.mocked(getAppSetting).mockImplementationOnce(() => {
                throw new Error('disk I/O error');
            });
            throw new Error('disk I/O error');
        });

        await vi.advanceTimersByTimeAsync(HOUR);
        await vi.waitFor(() => expect(error).toHaveBeenCalledTimes(2));
        expect(plannedBackups()).toBe(1);

        await vi.advanceTimersByTimeAsync(60_000);
        expect(plannedBackups()).toBe(2);
        expect(error).toHaveBeenCalledTimes(2);
    });

    it('omits images from automatic exports by default while keeping them in database backups', async () => {
        const photo = path.join(IMAGES_DIR, 'auto-default.jpg');
        writeFileSync(photo, 'jpeg bytes');
        try {
            // Leave auto_export_include_images unset to exercise the default fallback end to end.
            db.delete(appSettings).where(eq(appSettings.key, 'auto_export_include_images')).run();
            expect(getBackupSettings().exportIncludeImages).toBe(false);
            const { backup, export: exportFile } = await runAutomaticBackup('internal');

            const backupEntries = await extractZip(
                path.join(DATA_DIR, backup),
                path.join(DATA_DIR, 'auto-default-backup'),
                () => true
            );
            const exportEntries = await extractZip(
                path.join(DATA_DIR, exportFile),
                path.join(DATA_DIR, 'auto-default-export'),
                () => true
            );

            expect(backupEntries.sort()).toEqual(['cellar.db', 'images/auto-default.jpg']);
            expect(exportEntries).toEqual(['cellar-export.json']);
        } finally {
            rmSync(photo, { force: true });
        }
    });

    it('includes images in automatic exports when auto_export_include_images is enabled', async () => {
        const photo = path.join(IMAGES_DIR, 'auto-opt-in.jpg');
        writeFileSync(photo, 'jpeg bytes');
        try {
            setAppSetting('auto_export_include_images', 'true');
            const { backup, export: exportFile } = await runAutomaticBackup('internal');

            const backupEntries = await extractZip(
                path.join(DATA_DIR, backup),
                path.join(DATA_DIR, 'auto-opt-in-backup'),
                () => true
            );
            const exportEntries = await extractZip(
                path.join(DATA_DIR, exportFile),
                path.join(DATA_DIR, 'auto-opt-in-export'),
                () => true
            );

            expect(backupEntries.sort()).toEqual(['cellar.db', 'images/auto-opt-in.jpg']);
            expect(exportEntries.sort()).toEqual(['cellar-export.json', 'images/auto-opt-in.jpg']);
        } finally {
            setAppSetting('auto_export_include_images', 'false');
            rmSync(photo, { force: true });
        }
    });
});
