import { createWriteStream } from 'node:fs';
import { mkdir, open } from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream as NodeReadableStream } from 'node:stream/web';
import yauzl, { type Entry, type ZipFile } from 'yauzl';
import { MAX_ZIP_UNCOMPRESSED_BYTES } from '#lib/server/zip-limits.js';

/**
 * Largest zip upload accepted by the restore and import routes. A backup that the server already
 * has is restored or imported by its name, without this limit but within those of the extraction.
 */
export const MAX_ZIP_UPLOAD_BYTES = 500 * 1024 * 1024;

// A 64 KiB network chunk fills Node's default write queue on its own. Leave room for
// writev to batch chunks, with backpressure still applied at 1 MiB per active stream.
const ZIP_BUFFER_BYTES = 1024 * 1024;

/** Writes a zip as it arrives. The caller removes the temporary file, even on failure. */
export async function writeZipUpload(upload: ReadableStream<Uint8Array>, tempFile: string) {
    await pipeline(
        Readable.fromWeb(upload as NodeReadableStream<Uint8Array>),
        createWriteStream(tempFile, { highWaterMark: ZIP_BUFFER_BYTES })
    );
}

// A backup holds one database and one file per wine image: a few thousand entries for a large cellar.
const MAX_ZIP_ENTRIES = 10_000;

/** The archive cannot be used: corrupt, unsafe entry name, or over a limit. Routes answer 400. */
export class InvalidZipError extends Error {}

/**
 * Extracts the entries accepted by `shouldExtract` into `destDir`, keeping their relative paths,
 * and returns their names. Directory entries are skipped. The numbered layout names each extracted
 * file after its index in the result, so even identical paths have separate files.
 *
 * yauzl rejects absolute paths and `..` segments in entry names, so joining them to `destDir` is
 * safe. Limits use the sizes declared in the central directory: yauzl checks that each entry
 * inflates to exactly its declared size, so a lying header fails as a corrupt archive.
 */
export function extractZip(
    zipPath: string,
    destDir: string,
    shouldExtract: (entryName: string) => boolean,
    layout: 'paths' | 'numbered' = 'paths'
): Promise<string[]> {
    return new Promise((resolve, reject) => {
        yauzl.open(zipPath, { lazyEntries: true }, (openError, zipfile) => {
            if (openError) return reject(new InvalidZipError(openError.message));

            const extracted: string[] = [];
            let uncompressedBytes = 0;
            let block: Buffer | undefined;

            const fail = (error: Error) => {
                zipfile.close();
                reject(error);
            };

            const extractEntry = async (entry: Entry) => {
                uncompressedBytes += entry.uncompressedSize;
                if (uncompressedBytes > MAX_ZIP_UNCOMPRESSED_BYTES) {
                    throw new InvalidZipError('ZIP content is too large once uncompressed');
                }
                if (entry.fileName.endsWith('/') || !shouldExtract(entry.fileName)) return;

                const target = path.join(
                    destDir,
                    layout === 'numbered' ? String(extracted.length) : entry.fileName
                );
                if (layout === 'paths' || extracted.length === 0) {
                    await mkdir(path.dirname(target), { recursive: true });
                }
                if (
                    layout === 'numbered' &&
                    entry.compressionMethod === 0 &&
                    !entry.isEncrypted() &&
                    entry.compressedSize >= ZIP_BUFFER_BYTES
                ) {
                    block ??= Buffer.allocUnsafe(ZIP_BUFFER_BYTES);
                    await copyStoredEntry(zipfile, entry, zipPath, target, block);
                } else {
                    const stream = await zipfile.openReadStreamPromise(entry).catch(invalidZip);
                    await writeEntry(stream, target);
                }
                extracted.push(entry.fileName);
            };

            zipfile.on('error', (error: Error) => fail(new InvalidZipError(error.message)));
            zipfile.on('end', () => resolve(extracted));
            zipfile.on('entry', (entry: Entry) => {
                extractEntry(entry).then(() => zipfile.readEntry(), fail);
            });

            if (zipfile.entryCount > MAX_ZIP_ENTRIES) {
                return fail(new InvalidZipError(`ZIP has more than ${MAX_ZIP_ENTRIES} entries`));
            }
            zipfile.readEntry();
        });
    });
}

/** The limits of extractZip, as a log says them. */
export const EXTRACTION_LIMITS = `${MAX_ZIP_UNCOMPRESSED_BYTES / 1024 ** 3} GiB uncompressed, ${MAX_ZIP_ENTRIES} files`;

/** Whether an archive with these entry and byte totals fits within extractZip's limits. */
export function fitsExtractionLimits(entries: number, uncompressedBytes: number): boolean {
    return entries <= MAX_ZIP_ENTRIES && uncompressedBytes <= MAX_ZIP_UNCOMPRESSED_BYTES;
}

function invalidZip(error: Error): never {
    throw new InvalidZipError(error.message);
}

// Only a private upload can safely be reopened by name. Cellar stores photos without
// compression. yauzl has checked that the stored sizes match, and checks file bounds in
// readLocalFileHeader. Reuse one block across photos and finish each write before refilling it.
async function copyStoredEntry(
    zipfile: ZipFile,
    entry: Entry,
    upload: string,
    target: string,
    block: Buffer
) {
    const { fileDataStart } = await zipfile
        .readLocalFileHeaderPromise(entry, { minimal: true })
        .catch(invalidZip);
    await using source = await open(upload, 'r');
    await using destination = await open(target, 'w');
    let copied = 0;
    while (copied < entry.compressedSize) {
        const length = Math.min(block.length, entry.compressedSize - copied);
        const { bytesRead } = await source.read(block, 0, length, fileDataStart + copied);
        if (!bytesRead) throw new InvalidZipError('Unexpected end of ZIP entry');
        await destination.writeFile(block.subarray(0, bytesRead));
        copied += bytesRead;
    }
}

// The two streams report errors separately: a read error means a corrupt archive (400),
// a write error a server problem such as a full disk (500).
// yauzl emits inflate errors on the read stream without destroying it, and the stream holds a
// reference to the zip file descriptor: it must be destroyed or the descriptor leaks.
function writeEntry(readStream: Readable, target: string): Promise<void> {
    return new Promise((resolve, reject) => {
        const writeStream = createWriteStream(target, { highWaterMark: ZIP_BUFFER_BYTES });
        let failure: Error | undefined;
        readStream.on('error', (error) => {
            failure ??= new InvalidZipError(error.message);
            readStream.destroy();
            writeStream.destroy();
        });
        writeStream.on('error', (error) => {
            failure ??= error;
            readStream.destroy();
        });
        // Wait for pending writes to finish before the caller removes the temporary directory.
        writeStream.on('close', () => (failure ? reject(failure) : resolve()));
        readStream.pipe(writeStream);
    });
}
