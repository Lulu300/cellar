import { createWriteStream, type WriteStreamOptions } from 'node:fs';
import { Readable, Transform } from 'node:stream';
import { ZipArchive, type Archiver } from 'archiver';
import { imageContentType } from '#lib/server/upload.js';

/** The image formats Cellar serves are already compressed. */
export function storeImage(name: string): boolean {
    return imageContentType(name) !== undefined;
}

/** Counts observed while writing an archive, avoiding a post-write re-parse. */
export interface ZipWriteStats {
    entries: number;
    uncompressedBytes: number;
    compressedBytes: number;
}

/** Waits for the file to close, even on failure. The caller owns cleanup and publication. */
export function writeZip(
    path: string,
    addEntries: (archive: Archiver) => void,
    options: Pick<WriteStreamOptions, 'flush'> = {}
): Promise<ZipWriteStats> {
    return new Promise((resolve, reject) => {
        const archive = new ZipArchive({ zlib: { level: 6 } });
        const output = createWriteStream(path, options);
        let failure: Error | undefined;
        let entries = 0;
        let uncompressedBytes = 0;

        function fail(error: unknown) {
            if (failure) return;
            failure = error instanceof Error ? error : new Error(String(error));
            archive.abort();
            output.destroy();
        }

        // Track entry count and uncompressed byte sizes directly during archiving so callers can
        // check extraction limits without reopening and scanning the ZIP afterwards.
        archive.on('entry', (entry) => {
            entries += 1;
            if (entry.stats && typeof entry.stats.isFile === 'function' && entry.stats.isFile()) {
                uncompressedBytes += entry.stats.size;
            }
        });

        // archive.file() attaches fs stats (counted in the 'entry' listener above), whereas
        // archive.append() with a string, Buffer, Uint8Array or stream leaves entry.stats
        // undefined.
        const append = archive.append.bind(archive);
        archive.append = ((source, data) => {
            const input: unknown = source;
            if (!data?.stats) {
                if (typeof input === 'string') {
                    uncompressedBytes += Buffer.byteLength(input);
                } else if (input instanceof Uint8Array) {
                    uncompressedBytes += input.byteLength;
                } else if (input instanceof Readable) {
                    const counter = new Transform({
                        transform(chunk, _encoding, callback) {
                            uncompressedBytes +=
                                chunk instanceof Uint8Array
                                    ? chunk.byteLength
                                    : Buffer.byteLength(String(chunk));
                            callback(null, chunk);
                        }
                    });
                    input.on('error', (error) => counter.destroy(error));
                    input.pipe(counter);
                    return append(counter, data);
                }
            }
            if (input instanceof Uint8Array && !Buffer.isBuffer(input)) {
                return append(Buffer.from(input.buffer, input.byteOffset, input.byteLength), data);
            }
            return append(source, data);
        }) as Archiver['append'];

        // Archiver can skip a missing file with just a warning and finalize an incomplete zip.
        archive.on('warning', fail);
        archive.on('error', fail);
        output.on('error', fail);
        // Even a pending open creates the file after destroy(). Only then can it be removed.
        output.on('close', () =>
            failure
                ? reject(failure)
                : resolve({ entries, uncompressedBytes, compressedBytes: archive.pointer() })
        );
        try {
            archive.pipe(output);
            addEntries(archive);
            archive.finalize().catch(fail);
        } catch (error) {
            fail(error);
        }
    });
}
