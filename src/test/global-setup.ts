import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { migrateSchema, openDatabase } from '#lib/server/db/connection.js';

let templateDir: string | undefined;

/**
 * Migrates a single SQLite database once for the whole run, so each server test file copies a
 * ready schema instead of replaying every migration on disk.
 */
export function setup(): void {
    templateDir = mkdtempSync(path.join(realpathSync(tmpdir()), 'cellar-test-template-'));
    try {
        const templatePath = path.join(templateDir, 'cellar.db');
        const database = openDatabase(templatePath);
        try {
            migrateSchema(database);
            // Checkpoint and switch out of WAL so copying the single .db file is self-contained.
            database.$client.pragma('journal_mode = DELETE');
        } finally {
            database.$client.close();
        }
        process.env.CELLAR_TEST_TEMPLATE_DB = templatePath;
    } catch (error) {
        teardown();
        throw error;
    }
}

export function teardown(): void {
    delete process.env.CELLAR_TEST_TEMPLATE_DB;
    if (templateDir) {
        rmSync(templateDir, { recursive: true, force: true });
        templateDir = undefined;
    }
}
