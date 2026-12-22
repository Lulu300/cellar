import { existsSync, lstatSync, renameSync, writeFileSync, type Stats } from 'node:fs';
import { chmod, copyFile, lstat, readFile, rm, stat, utimes, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { IMAGES_DIR } from '#lib/server/paths.js';
import { detectImageType } from '#lib/server/upload.js';
import { MAX_WINE_IMAGE_BYTES } from '#lib/shared/images.js';
import { imageFilesInFolder } from './files';
import { cleanImage, withoutMetadata } from './metadata';
import { keepThumbnail } from './thumbnails';
import { createImageImportDir } from './zip-import';

/**
 * Removes the metadata of an image file that the app does not serve yet, as an upload does. One
 * larger than an upload may be is left as it is, rather than read into memory.
 */
export async function removeFileMetadata(file: string): Promise<void> {
    if ((await stat(file)).size > MAX_WINE_IMAGE_BYTES) return;
    const bytes = await readFile(file);
    const cleaned = withoutMetadata(bytes);
    if (!cleaned.equals(bytes)) await writeFile(file, cleaned);
}

/** Copies an image file as removeFileMetadata would leave it. */
export async function copyWithoutMetadata(source: string, target: string): Promise<void> {
    if ((await stat(source)).size > MAX_WINE_IMAGE_BYTES) return copyFile(source, target);
    await writeFile(target, withoutMetadata(await readFile(source)));
}

/** How many files one request cleans at most, so that it ends in seconds, even on a NAS. */
const FILES_PER_REQUEST = 20;

/** Why a stored image keeps its metadata. */
type LeftReason = 'too_large' | 'unsupported' | 'damaged' | 'changing' | 'error';

/**
 * Removes the metadata of the next stored images, by file name from the one after `after`, and
 * says which could not be cleaned. Every image file of the folder is one, even without a row:
 * /uploads serves it and backups hold it. Cleaning an image again changes nothing, so an
 * interrupted cleaning can start over.
 */
export async function cleanStoredImages(after = '') {
    const names = imageFilesInFolder().sort();
    const remaining = names.filter((name) => name > after);
    const batch = remaining.slice(0, FILES_PER_REQUEST);
    const left: { filename: string; reason: LeftReason }[] = [];
    let cleaned = 0;

    if (batch.length > 0) {
        const stagingDir = await createImageImportDir();
        try {
            for (const filename of batch) {
                const outcome = await cleanStoredImage(filename, stagingDir).catch((error) => {
                    console.error(`Could not remove the metadata of ${filename}:`, error);
                    return 'error' as const;
                });
                if (outcome === 'cleaned') cleaned += 1;
                else if (outcome) left.push({ filename, reason: outcome });
            }
        } finally {
            // The next start removes it
            await rm(stagingDir, { recursive: true, force: true }).catch((error) =>
                console.error(`Could not remove ${stagingDir}:`, error)
            );
        }
    }
    return {
        cleaned,
        left,
        processed: names.length - remaining.length + batch.length,
        total: names.length,
        next: remaining.length > batch.length ? batch[batch.length - 1] : null
    };
}

/** Cleans one image; null when it had nothing to remove, or was deleted meanwhile. */
async function cleanStoredImage(
    filename: string,
    stagingDir: string
): Promise<'cleaned' | LeftReason | null> {
    const file = path.join(IMAGES_DIR, filename);
    const before = await lstat(file).catch(ignoreMissing);
    if (!before) return null;
    if (before.size > MAX_WINE_IMAGE_BYTES) return 'too_large';
    const bytes = await readFile(file).catch(ignoreMissing);
    if (!bytes) return null;
    if (!detectImageType(bytes)) return 'unsupported';
    const cleaned = cleanImage(bytes);
    if (cleaned?.equals(bytes)) return null;
    if (changedLately(before)) return 'changing';
    if (!cleaned) return 'damaged';

    // Written apart and flushed, then renamed: neither a reader nor a power cut finds half a photo
    const staged = path.join(stagingDir, filename);
    await writeFile(staged, cleaned, { flush: true });
    try {
        // The admin lists the images by date, and another account may share the folder. The rights
        // last: some network shares refuse to set them.
        await utimes(staged, before.atime, before.mtime);
        await chmod(staged, before.mode & 0o777);
    } catch (error) {
        console.warn(`Could not keep the date and the rights of ${filename}:`, error);
    }
    const after = await stat(staged);
    // In the same tick, so that a photo deleted or replaced since it was read does not come back
    const now = lstatSync(file, { throwIfNoEntry: false });
    if (!now) return null;
    if (now.ino !== before.ino || now.ctimeMs !== before.ctimeMs) return 'changing';
    replaceFile(file, staged, bytes);
    await keepThumbnail(filename, before, after);
    return 'cleaned';
}

const SETTLED_MS = 60_000;

/**
 * Whether the file may still be being written, as by a copy to the folder of a NAS that pauses:
 * replaced now, it would stay cut. Such a copy often sets the date of the original on the file,
 * which may be any, but not that of its last change.
 */
const changedLately = ({ mtimeMs, ctimeMs }: Stats) =>
    [mtimeMs, ctimeMs].some((time) => Math.abs(Date.now() - time) < SETTLED_MS);

/** Renames `staged` to `file`, which holds `bytes`. */
function replaceFile(file: string, staged: string, bytes: Buffer): void {
    try {
        renameSync(staged, file);
    } catch (error) {
        // A network share may delete the target first, then fail
        if (!existsSync(file)) writeFileSync(file, bytes, { flush: true });
        throw error;
    }
}

function ignoreMissing(error: NodeJS.ErrnoException): null {
    if (error.code === 'ENOENT') return null;
    throw error;
}
