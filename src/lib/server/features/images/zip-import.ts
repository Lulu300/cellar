import { randomUUID } from 'node:crypto';
import { readdirSync, rmSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { IMAGES_DIR } from '#lib/server/paths.js';

const PREFIX = '.cellar-zip-import-';
const IMPORT_ID = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;

/** Stage on the images volume so that publishing each photo is one atomic rename. */
export async function createImageImportDir() {
    await mkdir(IMAGES_DIR, { recursive: true });
    const directory = path.join(IMAGES_DIR, PREFIX + randomUUID());
    await mkdir(directory, { mode: 0o700 });
    return directory;
}

/** Only at startup, before any imports start. */
export function removeImageImportLeftovers() {
    try {
        for (const entry of readdirSync(IMAGES_DIR, { withFileTypes: true })) {
            if (!entry.isDirectory() || !entry.name.startsWith(PREFIX)) continue;
            if (!IMPORT_ID.test(entry.name.slice(PREFIX.length))) continue;
            try {
                rmSync(path.join(IMAGES_DIR, entry.name), { recursive: true, force: true });
            } catch (error) {
                console.error(`Could not remove interrupted image import ${entry.name}:`, error);
            }
        }
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
        console.error('Could not look for interrupted image imports:', error);
    }
}
