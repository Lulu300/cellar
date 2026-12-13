import { createWriteStream } from 'node:fs';
import { ZipArchive, type Archiver } from 'archiver';
import { imageContentType } from '#lib/server/upload.js';

/** The image formats Cellar serves are already compressed. */
export function storeImage(name: string): boolean {
    return imageContentType(name) !== undefined;
}

/** Waits for the file to close, even on failure. The caller owns cleanup and publication. */
export function writeZip(path: string, addEntries: (archive: Archiver) => void): Promise<void> {
    return new Promise((resolve, reject) => {
        const archive = new ZipArchive({ zlib: { level: 9 } });
        const output = createWriteStream(path);
        let failure: Error | undefined;

        function fail(error: unknown) {
            if (failure) return;
            failure = error instanceof Error ? error : new Error(String(error));
            archive.abort();
            output.destroy();
        }

        // Archiver can skip a missing file with just a warning and finalize an incomplete zip.
        archive.on('warning', fail);
        archive.on('error', fail);
        output.on('error', fail);
        // Even a pending open creates the file after destroy(). Only then can it be removed.
        output.on('close', () => (failure ? reject(failure) : resolve()));
        try {
            archive.pipe(output);
            addEntries(archive);
            archive.finalize().catch(fail);
        } catch (error) {
            fail(error);
        }
    });
}
