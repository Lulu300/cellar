import { createHash, randomUUID } from 'node:crypto';
import type { Stats } from 'node:fs';
import { mkdir, open, readdir, readFile, rename, rm } from 'node:fs/promises';
import path from 'node:path';
import type { default as Sharp, Metadata } from 'sharp';
import { fileEtag } from '#lib/server/http/cache.js';
import { IMAGES_DIR } from '#lib/server/paths.js';
import { detectImageType } from '#lib/server/upload.js';
import { MAX_WINE_IMAGE_BYTES } from '#lib/shared/images.js';
import { findImageByFilename, imageFilenames } from './repository';
import type { statImageFile } from './service';

type ImageFile = NonNullable<Awaited<ReturnType<typeof statImageFile>>>;

/**
 * One small WebP copy per image, made the first time that a page shows it. In the images folder,
 * so on the same volume, but hidden: backups, exports and /uploads/wines leave it out. It can be
 * deleted at any time.
 */
const THUMBNAILS_DIR = path.join(IMAGES_DIR, '.thumbs');

/** What a thumbnail covers, in pixels: the largest place that shows one, on a dense screen. */
const WIDTH = 480;
const HEIGHT = 640;
const QUALITY = 75;

/** The largest image decoded: the 50 megapixels of a phone, such as 8160 × 6144. */
const MAX_PIXELS = 52_000_000;
/** What decodedBytes may give: 3 bytes for each of these pixels. */
const MAX_DECODED_BYTES = MAX_PIXELS * 3;
const MAX_SECONDS = 30;

/** How long a request waits for the thumbnails asked before its own. */
const MAX_WAIT_MS = 5_000;

/** How long to serve the originals before trying again, when no thumbnail can be made or stored. */
const PAUSE_MS = 60_000;
let pausedUntil = 0;

/** The thumbnails that cannot be made, so that each view does not decode their image again. */
const failed = new Set<string>();

/** The thumbnails being made or waiting, one decoded at a time to bound the memory. */
const pending = new Map<string, Promise<Buffer | null>>();
let queue: Promise<unknown> = Promise.resolve();

/** Hashed: a file name can take all of the 255 bytes that a file system allows. */
const keyOf = (filename: string) => createHash('sha256').update(filename).digest('hex');

/** The file name of the thumbnail of `filename`, for the version of the image with this ETag. */
const thumbnailName = (filename: string, etag: string) =>
    `${keyOf(filename)}.${etag.replace(/[^\da-f-]/g, '')}.webp`;

/**
 * Keeps the thumbnail of an image whose file changed but not its picture, so that cleaning a whole
 * library does not make them all again. Without one, the next view makes it.
 */
export async function keepThumbnail(filename: string, before: Stats, after: Stats): Promise<void> {
    const [from, to] = [before, after].map(({ size, mtimeMs }) =>
        path.join(THUMBNAILS_DIR, thumbnailName(filename, fileEtag(size, mtimeMs)))
    );
    await rename(from, to).catch(() => {});
}

/**
 * The thumbnail of the image `original`, named `filename`, made now when there is none for this
 * version of the file. Null when it cannot be made or stored, or takes too long, as behind those of
 * a whole library: the caller then serves the original, and the next view finds the thumbnail.
 */
export async function thumbnail(filename: string, original: ImageFile): Promise<Buffer | null> {
    const name = thumbnailName(filename, original.etag);
    const stored = await readFile(path.join(THUMBNAILS_DIR, name)).catch(() => null);
    if (stored) return stored;
    if (failed.has(name) || Date.now() < pausedUntil) return null;
    // Only the images of the cellar: a file system that ignores case finds one under many names.
    if (original.size > MAX_WINE_IMAGE_BYTES || !findImageByFilename(filename)) return null;

    let making = pending.get(name);
    if (!making) {
        making = queue.then(() => make(filename, name, original));
        queue = making;
        pending.set(name, making);
        void making.finally(() => pending.delete(name));
    }
    let timer: NodeJS.Timeout | undefined;
    const tooLong = new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), MAX_WAIT_MS);
    });
    return Promise.race([making, tooLong]).finally(() => clearTimeout(timer));
}

/** Makes and stores the thumbnail `name`. Never rejects. */
async function make(filename: string, name: string, original: ImageFile): Promise<Buffer | null> {
    const target = path.join(THUMBNAILS_DIR, name);
    // Made since the request looked for it
    const stored = await readFile(target).catch(() => null);
    if (stored) return stored;
    if (Date.now() < pausedUntil) return null;

    const partial = `${target}.${randomUUID()}.partial`;
    try {
        // Loaded here: on a processor that it does not support, the app runs without thumbnails
        const { default: sharp } = await import('sharp');
        await mkdir(THUMBNAILS_DIR, { recursive: true });
        // Opened before the image is decoded, which would be for nothing on a read-only volume
        const file = await open(partial, 'wx');
        let bytes: Buffer | null = null;
        try {
            // Not a failure of the image: it may be gone, or readable at the next view
            const source = await original.readBytes().catch(() => null);
            if (source) {
                bytes = await shrink(sharp, Buffer.from(source)).catch((error) => {
                    console.warn(`No thumbnail for the image ${filename}:`, error);
                    failed.add(name);
                    return null;
                });
            }
            if (bytes) {
                await file.writeFile(bytes);
                // Else a power cut could leave an empty file under the final name
                await file.datasync();
            }
        } finally {
            await file.close();
        }
        if (!bytes) return null;
        await rename(partial, target);
        const [key] = name.split('.');
        await removeThumbnails((entry) => entry !== name && entry.startsWith(key));
        // Deleted or renamed while its thumbnail was made
        if (!findImageByFilename(filename)) await rm(target, { force: true });
        return bytes;
    } catch (error) {
        console.error('No thumbnails for a minute, the original images are served:', error);
        pausedUntil = Date.now() + PAUSE_MS;
        return null;
    } finally {
        await rm(partial, { force: true }).catch(() => {});
    }
}

/** The image in WebP, upright, without its metadata; the first frame of an animated one. */
async function shrink(sharp: typeof Sharp, bytes: Buffer): Promise<Buffer> {
    // libvips reads more formats than the app accepts, such as SVG
    const type = detectImageType(bytes);
    if (!type) throw new Error('Not a JPEG, PNG, WebP or GIF image');
    sharp.cache(false);
    sharp.concurrency(1);
    const image = sharp(bytes, { limitInputPixels: MAX_PIXELS, sequentialRead: true });
    // The pixel limit is enough for a WebP, always of 8 bits, which reading its header decodes twice
    if (type.extension !== 'webp' && decodedBytes(await image.metadata()) > MAX_DECODED_BYTES) {
        throw new Error('Takes too much memory to decode');
    }
    return image
        .autoOrient()
        .resize(WIDTH, HEIGHT, { fit: 'outside', withoutEnlargement: true })
        .webp({ quality: QUALITY })
        .timeout({ seconds: MAX_SECONDS })
        .toBuffer();
}

/** About what an image takes in memory at once when it is decoded, from its header. */
function decodedBytes(image: Metadata): number {
    const samples = image.width * image.height * image.channels;
    if (image.format !== 'jpeg') return samples * (image.depth === 'uchar' ? 1 : 2);
    // Read line by line, unless progressive: then held whole, 2 bytes for each sample stored
    if (!image.isProgressive) return 0;
    return image.chromaSubsampling === '4:2:0' ? samples : samples * 2;
}

async function removeThumbnails(isObsolete: (name: string) => boolean) {
    const entries = await readdir(THUMBNAILS_DIR, { withFileTypes: true }).catch(
        (error: NodeJS.ErrnoException) => {
            if (error.code === 'ENOENT') return [];
            throw error;
        }
    );
    for (const entry of entries) {
        // Files only: a NAS may add its own folders, such as @eaDir
        if (!entry.isFile() || !isObsolete(entry.name)) continue;
        await rm(path.join(THUMBNAILS_DIR, entry.name), { force: true });
    }
}

/**
 * Removes the thumbnails of the images that are gone, once their rows are. `atStartup`, also those
 * that a stop left half written. A failure is only logged: no page shows them any more.
 */
export async function tidyThumbnails({ atStartup = false } = {}): Promise<void> {
    try {
        const kept = new Set([...imageFilenames()].map(keyOf));
        await removeThumbnails((entry) =>
            entry.endsWith('.partial') ? atStartup : !kept.has(entry.split('.')[0])
        );
    } catch (error) {
        console.error('Could not remove old thumbnails:', error);
    }
}
