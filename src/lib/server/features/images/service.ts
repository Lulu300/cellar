import { randomUUID } from 'node:crypto';
import { constants as fsConstants, createReadStream, existsSync, type Stats } from 'node:fs';
import {
    lstat,
    mkdir,
    mkdtemp,
    open,
    readFile,
    rename,
    rm,
    stat,
    writeFile
} from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import type { Tx } from '#lib/server/db/connection.js';
import { db } from '#lib/server/db/index.js';
import type { WineImage } from '#lib/server/db/schema.js';
import { fileEtag } from '#lib/server/http/cache.js';
import {
    ConflictError,
    invalidField,
    NotFoundError,
    OperationFailedError,
    ValidationError
} from '#lib/server/http/errors.js';
import { DATA_DIR, IMAGES_DIR, imageUrl, resolveInDir } from '#lib/server/paths.js';
import {
    detectImageFileType,
    detectImageType,
    imageContentType,
    newImageFileName
} from '#lib/server/upload.js';
import { storeImage, writeZip } from '#lib/server/write-zip.js';
import { extractZip, InvalidZipError, writeZipUpload } from '#lib/server/zip.js';
import { MAX_WINE_IMAGE_BYTES } from '#lib/shared/images.js';
import { keepingImageFiles, removeImageFile, renameImageFile } from './files';
import { withoutMetadata } from './metadata';
import {
    addOtherPhoto,
    deleteImageRows,
    getImage,
    getImages,
    findImageByFilename,
    imageFilenames,
    insertImage,
    listImages,
    mainPhotoId,
    markImageReplaced,
    otherPhotos,
    removeOtherPhoto,
    renameImageRow,
    setMainPhoto,
    tidyWinePhotos,
    winesUsingImages,
    producersUsingImages,
    wishesUsingImages
} from './repository';
import { tidyThumbnails } from './thumbnails';
import { createImageImportDir } from './zip-import';

/** The URL of each image, for the wine pages. */
export function listImageUrls() {
    return listImages().map((image) => ({ id: image.id, url: imageUrl(image) }));
}

/** The URL of each requested image by its id, querying only the ids actually referenced. */
export function imageUrlsForIds(ids: Iterable<string | null | undefined>): Map<string, string> {
    const unique = [...new Set([...ids].filter((id): id is string => Boolean(id)))];
    if (unique.length === 0) return new Map();
    return new Map(getImages(unique).map((image) => [image.id, imageUrl(image)]));
}

/** The image with the size and date of its file. */
async function withFileStats(image: WineImage) {
    const filePath = resolveInDir(IMAGES_DIR, image.filename);
    // A missing file, or a stored name that cannot designate one, is listed without file stats
    const stats = filePath ? await stat(filePath).catch(() => null) : null;
    return {
        id: image.id,
        filename: image.filename,
        path: image.path,
        size: stats?.size ?? 0,
        lastModified: stats?.mtime ?? image.updatedAt,
        url: imageUrl(image),
        createdAt: image.createdAt,
        updatedAt: image.updatedAt
    };
}

const OPEN_NO_FOLLOW = fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0);

/**
 * Metadata and lazy byte reader for the file named `name` in the image folder, as /uploads serves
 * it, or null when there is no such regular file or the name cannot designate one. Reading bytes
 * is deferred so `HEAD` and `304 Not Modified` never touch the file contents. Its type comes from
 * its extension, which a rename checks: a file of another format, such as one of a zip import, is
 * served as mere bytes.
 */
export async function statImageFile(name: string | null) {
    const filePath = resolveInDir(IMAGES_DIR, name);
    const stats = filePath ? await lstat(filePath).catch(() => null) : null;
    if (!filePath || !stats?.isFile()) return null;
    return {
        size: stats.size,
        contentType: imageContentType(filePath) ?? 'application/octet-stream',
        lastModified: stats.mtime,
        etag: fileEtag(stats.size, stats.mtimeMs),
        async readBytes() {
            // A buffer, not a file stream: undici wraps a Node stream body in a web stream that
            // throws an uncaught error, killing the server, when the client hangs up just before
            // the end of the file. In production, server.js streams /uploads/wines/* directly over
            // Node's ServerResponse instead.
            const handle = await open(filePath, OPEN_NO_FOLLOW);
            try {
                return new Uint8Array(await handle.readFile());
            } finally {
                await handle.close();
            }
        }
    };
}

/** The wines, producers and wishes that use each of these images: what `users(imageId)` gives. */
function usersOf(imageIds: string[], tx: Tx = db) {
    const wines = Map.groupBy(winesUsingImages(imageIds, tx), (wine) => wine.imageId);
    const producers = Map.groupBy(producersUsingImages(imageIds, tx), (row) => row.imageId);
    const wishes = Map.groupBy(wishesUsingImages(imageIds, tx), (wish) => wish.imageId);
    return (imageId: string) => ({
        wines: (wines.get(imageId) ?? []).map(({ id, name, producer }) => ({ id, name, producer })),
        producers: (producers.get(imageId) ?? []).map(({ id, name }) => ({ id, name })),
        // A wish with a photo always has a text (wishes_wine_or_text_check).
        wishes: (wishes.get(imageId) ?? []).map(({ id, name }) => ({ id, name: name ?? '' }))
    });
}

type ImageUsers = ReturnType<ReturnType<typeof usersOf>>;

const isUsed = ({ wines, producers, wishes }: ImageUsers) =>
    wines.length + producers.length + wishes.length > 0;

/** The image as GET /api/admin/images lists it, with the wines and the wishes that use it. */
async function listedImage(image: WineImage, users: (imageId: string) => ImageUsers) {
    return { ...(await withFileStats(image)), ...users(image.id) };
}

// Node runs 4 file calls at a time and queues the others in their order: one call per image at once
// would put every other request for a file, a photo among them, behind the whole library.
const MAX_PENDING_STATS = 32;

/** As `Promise.all(items.map(task))`, with `limit` tasks at most in progress. */
async function mapWithLimit<T, R>(items: T[], limit: number, task: (item: T) => Promise<R>) {
    const results = new Array<R>(items.length);
    // Shared by the workers: each one takes the next item when its task is done.
    const queue = items.entries();
    const worker = async () => {
        for (const [index, item] of queue) results[index] = await task(item);
    };
    await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
    return results;
}

/**
 * Every image with the size and date of its file, and the wines, producers and wishes that use it,
 * newest first. The stored names are random, so what uses them tells most images apart.
 */
export async function listImagesWithStats() {
    const images = listImages();
    const users = usersOf(images.map((image) => image.id));
    const listed = await mapWithLimit(images, MAX_PENDING_STATS, (image) =>
        listedImage(image, users)
    );
    return listed.sort(
        (a, b) => new Date(b.lastModified).getTime() - new Date(a.lastModified).getTime()
    );
}

// What most file systems allow, in bytes of UTF-8: a longer name failed with a 500.
const MAX_FILE_NAME_BYTES = 255;

/**
 * Renames the image and its file, and returns it as the list of images gives it. The new name must
 * be a plain file name of 255 bytes at most with an image extension, which sets the type /uploads
 * serves it with.
 */
export async function renameImage(imageId: string, newFilename: string) {
    const newPath = resolveInDir(IMAGES_DIR, newFilename);
    if (
        !newPath ||
        Buffer.byteLength(newFilename) > MAX_FILE_NAME_BYTES ||
        !imageContentType(newFilename)
    ) {
        throw new ValidationError(
            'invalid_file_name',
            'An image name must be a plain file name of 255 bytes at most, ending in .jpg, .jpeg, .png, .gif or .webp',
            { kind: 'image' }
        );
    }

    const image = getImage(imageId);
    if (!image) throw new NotFoundError('Image not found');
    const oldPath = resolveInDir(IMAGES_DIR, image.filename);

    const taken = () =>
        new ConflictError('duplicate_name', 'An image with this filename already exists');
    if (findImageByFilename(newFilename)) throw taken();
    if (!oldPath || !existsSync(oldPath)) {
        throw new NotFoundError('Physical image file not found');
    }
    if (existsSync(newPath)) throw taken();

    // The file is renamed last, inside the transaction: if either fails, neither changes.
    const updated = db.transaction((tx) => {
        const row = renameImageRow(imageId, newFilename, tx);
        if (!row) throw new NotFoundError('Image not found');
        renameImageFile(image.filename, oldPath, newPath);
        return row;
    });
    await tidyThumbnails();

    return listedImage(updated, usersOf([imageId]));
}

/**
 * Deletes images. Without `force`, images that wines, producers or wishes use are refused with a
 * ConflictError that lists them, so that the user can confirm; with it, they are removed from
 * them first, a wine that loses its main photo taking its next one. Ids that
 * match no image are ignored: another tab may have deleted them already.
 */
export async function deleteImages(imageIds: string[], force: boolean): Promise<void> {
    // One transaction: no wine can take one of these images between the check and the
    // deletion, and no wine keeps pointing to a deleted image or loses its image for nothing.
    const deletedImages = db.transaction((tx) => {
        const images = getImages(imageIds, tx);
        const users = usersOf(imageIds, tx);
        const inUse = images
            .map((image) => ({ id: image.id, filename: image.filename, ...users(image.id) }))
            .filter(isUsed);
        // Decided on images that exist: a reference to a missing image, left by data older than
        // the foreign key, would otherwise refuse the deletion with nothing to show.
        if (inUse.length > 0 && !force) {
            throw new ConflictError('in_use', 'Images are used by wines, producers or wishes', {
                inUse
            });
        }

        // The foreign keys remove them from the wines, producers and wishes that use them (ON DELETE SET
        // NULL for a main photo and a wish, CASCADE for the other photos of a wine).
        deleteImageRows(imageIds, tx);
        tidyWinePhotos(tx);
        return images;
    });
    await removeImageFiles(deletedImages);
}

/**
 * Deletes the rows of those of these images that no wine and no wish uses any more, and returns
 * them, for removeImageFiles to remove their files once the transaction is over.
 */
export function dropUnusedImages(imageIds: string[], tx: Tx): WineImage[] {
    const users = usersOf(imageIds, tx);
    const unused = getImages(imageIds, tx).filter((image) => !isUsed(users(image.id)));
    deleteImageRows(
        unused.map((image) => image.id),
        tx
    );
    return unused;
}

/**
 * Removes the files of images whose rows are gone. Files go last, as they cannot be restored:
 * once the rows are gone the images are deleted for the app.
 */
export async function removeImageFiles(images: WineImage[]): Promise<void> {
    for (const image of images) await removeImageFile(image.filename);
    if (images.length > 0) await tidyThumbnails();
}

/** Saves an uploaded image, recognised by its content, under a new name and without its metadata. */
async function saveImage(bytes: Buffer) {
    const imageType = detectImageType(bytes);
    if (!imageType) return null;
    const filename = newImageFileName(imageType);
    await mkdir(IMAGES_DIR, { recursive: true });
    const cleaned = withoutMetadata(bytes);
    await writeFile(path.join(IMAGES_DIR, filename), cleaned);
    return { image: insertImage(filename), type: imageType, size: cleaned.length };
}

/** Saves the image of the wine form, or of a wine's photos. */
export async function uploadImage(file: File) {
    const saved = await saveImage(Buffer.from(await file.arrayBuffer()));
    if (!saved) {
        throw invalidField(
            'image',
            'Invalid file type. Only JPEG, PNG, WebP, and GIF images are allowed.'
        );
    }
    return {
        imageId: saved.image.id,
        url: imageUrl(saved.image),
        filename: saved.image.filename,
        size: saved.size,
        type: saved.type.mimeType
    };
}

const wineNotFound = () => new NotFoundError('Wine definition not found');
const photoNotFound = () => new NotFoundError('This image is not a photo of this wine');

/** The id of the main photo of the wine, or a NotFoundError when there is no such wine. */
function mainPhotoOf(definitionId: string, tx: Tx = db): string | null {
    const imageId = mainPhotoId(definitionId, tx);
    if (imageId === undefined) throw wineNotFound();
    return imageId;
}

/**
 * Keeps the photos of a wine whose fields were all replaced, its main photo included: a main photo
 * replaced stays among the others, as « Make it the main photo » keeps it, so that no photo leaves
 * the wine unasked; a main photo removed gives way to the next one.
 */
export function followMainPhotoChange(definitionId: string, formerMainId: string | null, tx: Tx) {
    const mainId = mainPhotoId(definitionId, tx);
    if (formerMainId && mainId && mainId !== formerMainId) {
        addOtherPhoto(definitionId, formerMainId, tx);
    }
    tidyWinePhotos(tx);
}

/** The photos of a wine, its main one first, then the others from the oldest. */
export function listWinePhotos(definitionId: string) {
    const mainId = mainPhotoOf(definitionId);
    const main = mainId ? getImage(mainId) : undefined;
    return [main, ...otherPhotos(definitionId)]
        .filter((image) => image !== undefined)
        .map((image) => ({ imageId: image.id, url: imageUrl(image), main: image === main }));
}

/** Saves a photo of the wine: its main one when it has none yet. */
export async function addWinePhoto(definitionId: string, file: File) {
    // Checked first, so that a photo of an unknown wine leaves no file behind. A wine deleted while
    // its photo uploads leaves the image in Admin › Images, where it can be deleted: too rare to undo.
    mainPhotoOf(definitionId);
    const { imageId } = await uploadImage(file);
    db.transaction((tx) => {
        addOtherPhoto(definitionId, imageId, tx);
        tidyWinePhotos(tx);
    });
    return listWinePhotos(definitionId);
}

/** Makes one of the photos of the wine its main one; the main one before stays among the others. */
export function chooseMainPhoto(definitionId: string, imageId: string) {
    db.transaction((tx) => {
        const mainId = mainPhotoOf(definitionId, tx);
        if (mainId === imageId) return;
        if (!removeOtherPhoto(definitionId, imageId, tx)) throw photoNotFound();
        if (mainId) addOtherPhoto(definitionId, mainId, tx);
        setMainPhoto(definitionId, imageId, tx);
    });
    return listWinePhotos(definitionId);
}

/**
 * Removes a photo from the wine, and deletes the image when no other wine and no wish uses it. A
 * main photo removed gives way to the next one.
 */
export async function removeWinePhoto(definitionId: string, imageId: string): Promise<void> {
    const deleted = db.transaction((tx) => {
        if (mainPhotoOf(definitionId, tx) === imageId) setMainPhoto(definitionId, null, tx);
        else if (!removeOtherPhoto(definitionId, imageId, tx)) throw photoNotFound();
        tidyWinePhotos(tx);
        return dropUnusedImages([imageId], tx);
    });
    await removeImageFiles(deleted);
}

/** Saves the images that the admin page uploads, each on its own: one that fails is reported. */
export async function uploadImages(files: File[]) {
    if (files.length === 0) throw invalidField('images', 'No image files provided');

    const successful = [];
    const failed = [];
    for (const file of files) {
        try {
            if (file.size > MAX_WINE_IMAGE_BYTES) {
                failed.push({
                    filename: file.name,
                    error: `Image file too large (max ${MAX_WINE_IMAGE_BYTES / 1024 / 1024} MB)`
                });
                continue;
            }
            const saved = await saveImage(Buffer.from(await file.arrayBuffer()));
            if (!saved) {
                failed.push({
                    filename: file.name,
                    error: 'File must be a JPEG, PNG, WebP or GIF image'
                });
                continue;
            }
            successful.push({
                originalFilename: file.name,
                filename: saved.image.filename,
                imageId: saved.image.id
            });
        } catch (error) {
            console.error(`Error processing image ${file.name}:`, error);
            failed.push({
                filename: file.name,
                error: error instanceof Error ? error.message : 'Unknown error'
            });
        }
    }
    return {
        success: true,
        message: `Processed ${files.length} images`,
        successful,
        failed
    };
}

/**
 * Removes the metadata of an image file, as an upload does. One larger than an upload may be is left
 * as it is, rather than read into memory.
 */
async function removeFileMetadata(file: string): Promise<void> {
    if ((await stat(file)).size > MAX_WINE_IMAGE_BYTES) return;
    const bytes = await readFile(file);
    const cleaned = withoutMetadata(bytes);
    if (!cleaned.equals(bytes)) await writeFile(file, cleaned);
}

/** What happened to one file of a zip import. */
interface ZipImportDetail {
    filename: string;
    status: 'success' | 'skipped' | 'error';
    reason: string;
}

/**
 * Copies the images of a zip into IMAGES_DIR, for the image rows that already have their name
 * (an export's rows without their files). Every file of the zip is reported: like an upload, an
 * image is recognised by its content, and a second file of the same name never replaces the first.
 */
export async function importImagesZip(upload: ReadableStream<Uint8Array>) {
    const tempDir = await mkdtemp(path.join(DATA_DIR, 'temp-zip-import-'));
    const tempZipPath = path.join(tempDir, 'upload.zip');
    let tempExtractDir: string | undefined;
    try {
        await writeZipUpload(upload, tempZipPath);
        tempExtractDir = await createImageImportDir();

        // Extract every file first, so that a corrupt archive fails before any file is replaced.
        // Hidden files (.DS_Store) and the resource forks of a zip made on a Mac (__MACOSX/) are
        // not files the user put in the zip: they are left out of the report.
        const entries = await extractZip(
            tempZipPath,
            tempExtractDir,
            (name) =>
                !name
                    .split('/')
                    // `./`, which some tar tools put before each name, is not hidden
                    .some((part) => (part.startsWith('.') && part !== '.') || part === '__MACOSX'),
            'numbered'
        );
        if (entries.length === 0) {
            throw invalidField('zipFile', 'No files found in ZIP archive');
        }

        const existingFilenames = imageFilenames();
        const copied = new Set<string>();
        const details: ZipImportDetail[] = [];

        for (const [index, entryName] of entries.entries()) {
            const sourcePath = path.join(tempExtractDir, String(index));
            const filename = path.basename(entryName);
            const report = (status: ZipImportDetail['status'], reason: string) =>
                details.push({ filename, status, reason });
            try {
                const targetPath = resolveInDir(IMAGES_DIR, filename);
                if (!targetPath) {
                    report('error', 'invalid_filename');
                } else if (!(await detectImageFileType(sourcePath))) {
                    report('error', 'not_an_image');
                } else if (!existingFilenames.has(filename)) {
                    report('skipped', 'filename_not_found_in_database');
                } else if (copied.has(filename)) {
                    report('error', 'duplicate_filename');
                } else {
                    await removeFileMetadata(sourcePath);
                    await rename(sourcePath, targetPath);
                    copied.add(filename);
                    // After the rename, so that no browser keeps the old photo under the new URL
                    markImageReplaced(filename);
                    report('success', 'image_imported_successfully');
                }
            } catch (error) {
                console.error(`Error processing ${filename}:`, error);
                report('error', error instanceof Error ? error.message : 'Unknown error');
            }
        }

        const count = (status: ZipImportDetail['status']) =>
            details.filter((detail) => detail.status === status).length;
        const [successful, skipped, errors] = [count('success'), count('skipped'), count('error')];
        return {
            success: true,
            message: `ZIP import completed. ${successful} successful, ${skipped} skipped, ${errors} errors`,
            successful,
            skipped,
            errors,
            summary: details,
            totalProcessed: entries.length
        };
    } catch (error) {
        if (error instanceof InvalidZipError) {
            throw invalidField('zipFile', `Invalid ZIP file: ${error.message}`);
        }
        throw error;
    } finally {
        await Promise.all([
            rm(tempDir, { recursive: true, force: true }),
            tempExtractDir && rm(tempExtractDir, { recursive: true, force: true })
        ]);
    }
}

interface ZipFile {
    path: string;
    name: string;
    stats: Stats;
}

/** Writes the files of these images to a temporary zip, and returns its path and size. */
async function writeImagesZip(imageIds: string[]) {
    const byId = new Map(getImages(imageIds).map((image) => [image.id, image]));
    const images = imageIds.flatMap((id) => byId.get(id) ?? []);
    if (images.length === 0) throw new NotFoundError('No images found for the provided IDs');

    const files: ZipFile[] = [];
    for (const image of images) {
        // The stored path is ignored: imports used to accept any value, and every image lives in
        // IMAGES_DIR
        const imagePath = resolveInDir(IMAGES_DIR, image.filename);
        if (!imagePath) {
            console.warn(`Invalid image filename: ${image.filename}`);
            continue;
        }
        const stats = await stat(imagePath).catch(() => null);
        if (!stats?.isFile()) {
            console.warn(`Image file not found: ${imagePath}`);
            continue;
        }
        files.push({ path: imagePath, name: image.filename, stats });
    }
    if (files.length === 0) throw new NotFoundError('No valid image files found on disk');

    const zipPath = path.join(DATA_DIR, `temp-images-${randomUUID()}.zip`);
    try {
        await writeZip(zipPath, (archive) => {
            // Giving archiver the stats keeps the order of the requested images.
            for (const { path, name, stats } of files) {
                const options = { name, stats, store: storeImage(name) };
                archive.file(path, options);
            }
        });
        return { zipPath, size: (await stat(zipPath)).size };
    } catch (error) {
        console.error('Could not write the zip of images:', error);
        await rm(zipPath, { force: true });
        const unreadable = files.find((file) => file.path === (error as { path?: string }).path);
        if (!unreadable) throw error;
        throw new OperationFailedError(
            'image_unreadable',
            `Image file cannot be read: ${unreadable.name}`,
            { filename: unreadable.name }
        );
    }
}

/**
 * A zip of the files of these images, in the order of `imageIds`. Like a backup, it is written to
 * a temporary file, then streamed from it: the images of a cellar can weigh more than the memory
 * of a NAS, and a file that cannot be read fails the request before anything is sent. Missing
 * files are left out.
 */
export async function zipImages(imageIds: string[]) {
    const { zipPath, size } = await keepingImageFiles(() => writeImagesZip(imageIds));
    const zip = createReadStream(zipPath);
    // Once sent, or once the client hung up
    zip.on('close', () => {
        rm(zipPath, { force: true }).catch((error) =>
            console.error(`Could not remove the temporary zip ${zipPath}:`, error)
        );
    });
    const date = new Date().toISOString().slice(0, 10);
    return {
        filename: `wine-images-${date}.zip`,
        size,
        body: Readable.toWeb(zip) as ReadableStream<Uint8Array>
    };
}
