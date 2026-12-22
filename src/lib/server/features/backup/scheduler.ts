import { existsSync, rmSync } from 'node:fs';
import { ApiError } from '#lib/server/http/errors.js';
import { runAsWrite } from '#lib/server/write-gate.js';
import type { Tx } from '#lib/server/db/connection.js';
import {
    getAppSetting,
    getStoredAppSettings,
    putBackAppSettings,
    setAppSetting,
    type StoredAppSettings
} from '#lib/server/features/settings/repository.js';
import { createExportZip } from '#lib/server/features/backup/export.js';
import { DATA_DIR } from '#lib/server/paths.js';
import { backupTimestamp, createBackupZip } from './archive';
import {
    applyRetention,
    automaticFileName,
    discardAutomaticExport,
    publishArchive,
    syncBackupDirectory,
    type AutomaticSource
} from './files';

export const BACKUP_SETTING_KEYS = {
    enabled: 'auto_backup_enabled',
    intervalHours: 'auto_backup_interval',
    keepCount: 'auto_backup_keep_count',
    mode: 'auto_backup_mode',
    lastBackup: 'last_auto_backup',
    exportIncludeImages: 'auto_export_include_images'
};

export const BACKUP_MODES = ['internal', 'cron'] as const;
export type BackupMode = (typeof BACKUP_MODES)[number];

export const INTERVAL_HOURS = { min: 1, max: 168, default: 24 };
export const KEEP_COUNT = { min: 1, max: 50, default: 7 };

function isInRange(value: unknown, range: { min: number; max: number }): value is number {
    return (
        Number.isInteger(value) && (value as number) >= range.min && (value as number) <= range.max
    );
}

export interface BackupSettings {
    enabled: boolean;
    intervalHours: number;
    keepCount: number;
    mode: BackupMode;
    /** ISO date of the last automatic backup, or '' before the first one. */
    lastBackup: string;
    /** Whether automatic JSON exports also copy images (the DB backup always includes them). */
    exportIncludeImages: boolean;
}

/** The stored settings, with the default of any value missing or invalid. */
export function getBackupSettings(): BackupSettings {
    const read = (key: string) => getAppSetting(key)?.value;
    const number = (key: string, range: typeof INTERVAL_HOURS) => {
        const value = Number(read(key));
        return isInRange(value, range) ? value : range.default;
    };
    const mode = read(BACKUP_SETTING_KEYS.mode);
    return {
        enabled: read(BACKUP_SETTING_KEYS.enabled) === 'true',
        intervalHours: number(BACKUP_SETTING_KEYS.intervalHours, INTERVAL_HOURS),
        keepCount: number(BACKUP_SETTING_KEYS.keepCount, KEEP_COUNT),
        mode: mode === 'cron' ? 'cron' : 'internal',
        lastBackup: read(BACKUP_SETTING_KEYS.lastBackup) ?? '',
        exportIncludeImages: read(BACKUP_SETTING_KEYS.exportIncludeImages) === 'true'
    };
}

/** The stored values of the settings, as they are, for putBackBackupSettings. */
export function storedBackupSettings(): StoredAppSettings {
    return getStoredAppSettings(Object.values(BACKUP_SETTING_KEYS));
}

/**
 * Like the cron token, the settings belong to the instance, not to the data: after a restore,
 * automatic backups go on as before it, whatever mode the backup was taken in.
 */
export function putBackBackupSettings(staged: Tx, stored: StoredAppSettings): void {
    putBackAppSettings(stored, staged);
}

/**
 * Writes an automatic backup and an automatic export, then deletes the oldest ones beyond the
 * number to keep. Returns the names of the two files.
 */
export async function runAutomaticBackup(source: AutomaticSource) {
    const startedAt = new Date();
    const timestamp = backupTimestamp(startedAt);
    const backup = automaticFileName('backup', source, timestamp);
    const exportFile = automaticFileName('export', source, timestamp);

    const backupPath = `${DATA_DIR}/${backup}`;
    const exportPath = `${DATA_DIR}/${exportFile}`;
    const pending = `${backupPath}.partial`;
    if (existsSync(backupPath) || existsSync(exportPath) || existsSync(pending)) {
        throw new Error(`An automatic backup already exists for ${timestamp}`);
    }
    // A repeatedly failing export must not fill the disk with unpaired backups. Leave the
    // last good pair untouched until both archives have been written.
    const { exportIncludeImages } = getBackupSettings();
    await createBackupZip(pending);
    let exportCreated = false;
    try {
        // A stop after the export rename must leave its matching .partial for startup.
        syncBackupDirectory();
        await createExportZip(exportPath, 'automatic-export', {
            includeImages: exportIncludeImages
        });
        exportCreated = true;
        syncBackupDirectory();
        publishArchive(pending, backupPath);
    } catch (error) {
        if (exportCreated) discardAutomaticExport(exportPath);
        rmSync(pending, { force: true });
        throw error;
    }
    // Both files now exist. A sync failure must preserve them and skip the timestamp and retention.
    syncBackupDirectory();
    setAppSetting(BACKUP_SETTING_KEYS.lastBackup, startedAt.toISOString());

    const { keepCount } = getBackupSettings();
    await applyRetention('backup', keepCount);
    await applyRetention('export', keepCount);
    console.log(`🗄️  Automatic backup (${source}) created:`, backup);
    return { backup, export: exportFile };
}

const HOUR = 60 * 60 * 1000;

let timer: NodeJS.Timeout | undefined;
let running = false;
// In memory: after a failed backup, the next attempt waits one interval instead of starting again
// at once, and after a restart it is due at once.
let lastFailure = 0;

/**
 * Plans the next automatic backup from the current settings, replacing the planned one: called at
 * startup, and whenever the settings or the database change. A backup that is due runs now.
 */
export function reschedule(): void {
    clearTimeout(timer);
    timer = undefined;
    // The running backup calls this again when it ends.
    if (running) return;

    const settings = getBackupSettings();
    if (!settings.enabled || settings.mode !== 'internal') {
        console.log('📅 No automatic backup planned (disabled, or left to a cron job)');
        return;
    }

    const interval = settings.intervalHours * HOUR;
    const last = Math.max(Date.parse(settings.lastBackup) || 0, lastFailure);
    const now = Date.now();
    // Never further than one interval away, should the last backup bear a date in the future.
    const delay = last ? Math.min(Math.max(last + interval - now, 0), interval) : interval;
    planBackup(delay);
}

function planBackup(delay: number): void {
    timer = setTimeout(() => void runScheduledBackup(), delay);
    // A pending timer keeps Node alive after adapter-node closes the server on SIGTERM, so without
    // unref() `docker stop` would end with SIGKILL.
    timer.unref();
    console.log(`📅 Next automatic backup: ${new Date(Date.now() + delay).toLocaleString()}`);
}

/** Runs a backup, then plans the next one. Never rejects: that would stop the server. */
async function runScheduledBackup(): Promise<void> {
    running = true;
    try {
        await runAsWrite(() => runAutomaticBackup('internal'));
    } catch (error) {
        if (error instanceof ApiError && error.code === 'writes_held') {
            // The first backup has no lastBackup yet. Recomputing its due time would postpone
            // it a whole interval; an overdue backup would spin. Retry like an HTTP writer.
            planBackup(10_000);
            return;
        }
        lastFailure = Date.now();
        console.error('❌ The automatic backup failed:', error);
    } finally {
        running = false;
    }
    planNext();
}

/** Plans the next backup, again every minute while the settings cannot be read. */
function planNext(): void {
    try {
        reschedule();
    } catch (error) {
        console.error('❌ The next automatic backup could not be planned:', error);
        timer = setTimeout(planNext, 60_000);
        timer.unref();
    }
}
