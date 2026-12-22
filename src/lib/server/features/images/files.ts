import {
    constants,
    copyFileSync,
    readdirSync,
    renameSync,
    rmSync,
    statSync,
    utimesSync
} from 'node:fs';
import { setImmediate } from 'node:timers/promises';
import { IMAGES_DIR, isImageFileName, resolveInDir } from '#lib/server/paths.js';
import { findImageByFilename } from './repository';

/**
 * The images a backup holds: the regular files of IMAGES_DIR that the app can serve. Hidden files
 * (.DS_Store, a NAS's .@__thumb) and folders are left out, as a restore would refuse them.
 */
export function imageFilesInFolder(): string[] {
    try {
        return readdirSync(IMAGES_DIR, { withFileTypes: true })
            .filter((entry) => entry.isFile() && isImageFileName(entry.name))
            .map((entry) => entry.name);
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
        throw error;
    }
}

/** How many archives are being written: each needs every image file it found when it started. */
let archives = 0;
/** The files to remove once no archive needs them. A stop before that leaves them on the disk. */
const postponed = new Set<string>();

/** Runs `task`, which writes image files to an archive: until it ends, none of them goes. */
export async function keepingImageFiles<T>(task: () => Promise<T>): Promise<T> {
    archives += 1;
    try {
        return await task();
    } finally {
        archives -= 1;
        if (archives === 0) await removePostponed();
    }
}

async function removePostponed(): Promise<void> {
    for (const filename of [...postponed]) {
        postponed.delete(filename);
        // An import may have brought back an image of this name, or a rename may have failed
        if (!findImageByFilename(filename)) await removeImageFile(filename);
    }
}

/**
 * Removes the file of an image that no row names any more, at once or when the archives being
 * written are done. A failure is only logged. A stored name that is not a plain file name cannot
 * designate one of our files.
 */
export async function removeImageFile(filename: string): Promise<void> {
    if (archives > 0) {
        postponed.add(filename);
        return;
    }
    const filePath = resolveInDir(IMAGES_DIR, filename);
    if (!filePath) return;
    try {
        // At once: an archive that starts now must not find a file on its way out
        rmSync(filePath, { force: true });
    } catch (error) {
        console.error(`Error deleting image file ${filename}:`, error);
    }
    // Between the files of a large deletion, the other requests go on
    await setImmediate();
}

/** Renames the file `oldName` of an image, whose old name also stays while an archive may need it. */
export function renameImageFile(oldName: string, oldPath: string, newPath: string): void {
    if (archives === 0) return renameSync(oldPath, newPath);
    try {
        copyFileSync(oldPath, newPath, constants.COPYFILE_EXCL);
    } catch (error) {
        // Not a file that another program has just put there
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') rmSync(newPath, { force: true });
        throw error;
    }
    try {
        // The admin lists the images by date
        const { atime, mtime } = statSync(oldPath);
        utimesSync(newPath, atime, mtime);
    } catch (error) {
        console.warn(`Could not keep the date of the image file ${oldName}:`, error);
    }
    postponed.add(oldName);
}
