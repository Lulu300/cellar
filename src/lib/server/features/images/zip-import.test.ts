import { mkdirSync, readdirSync, rmdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { expect, it, vi } from 'vitest';
import { IMAGES_DIR, resolveInDir } from '#lib/server/paths.js';
import { createImageImportDir, removeImageImportLeftovers } from './zip-import';

it('does not log an error on the first startup before any image was uploaded', () => {
    rmdirSync(IMAGES_DIR);
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
        removeImageImportLeftovers();
        expect(error).not.toHaveBeenCalled();
    } finally {
        error.mockRestore();
    }
});

it('stages outside the served names and removes only interrupted imports on startup', async () => {
    const staging = await createImageImportDir();
    expect(path.dirname(staging)).toBe(IMAGES_DIR);
    expect(resolveInDir(IMAGES_DIR, path.basename(staging))).toBeNull();
    writeFileSync(path.join(staging, '0'), 'partial image');

    mkdirSync(path.join(IMAGES_DIR, '.cellar-zip-import-backup'));
    writeFileSync(
        path.join(IMAGES_DIR, '.cellar-zip-import-9c2a087e-46e8-470c-bf63-2d522d3e2be0'),
        'ordinary file'
    );
    writeFileSync(path.join(IMAGES_DIR, 'label.jpg'), 'image');

    removeImageImportLeftovers();
    expect(readdirSync(IMAGES_DIR).sort()).toEqual([
        '.cellar-zip-import-9c2a087e-46e8-470c-bf63-2d522d3e2be0',
        '.cellar-zip-import-backup',
        'label.jpg'
    ]);
});
