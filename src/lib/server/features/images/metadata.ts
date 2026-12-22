import { crc32 } from 'node:zlib';
import { detectImageType } from '#lib/server/upload.js';

/**
 * The image `bytes` without what its file says beside the picture: the position where it was taken,
 * the date, the device, the small copy of the photo before its edits... The pixels are not encoded
 * again: the parts that draw the image are copied, and only the orientation is kept of the rest, as
 * browsers turn the photo by it. Null for a file too damaged to be followed, or not an image.
 */
export function cleanImage(bytes: Buffer): Buffer | null {
    const type = detectImageType(bytes);
    if (!type) return null;
    try {
        const kept = new Kept(bytes.length);
        CLEANERS[type.extension](bytes, kept);
        return kept.bytes();
    } catch (error) {
        console.warn('Metadata not removed from a damaged image:', error);
        return null;
    }
}

/** As cleanImage, but a file that it cannot follow is returned as it is. */
export const withoutMetadata = (bytes: Buffer): Buffer => cleanImage(bytes) ?? bytes;

/** For each extension of detectImageType, what copies the parts of an image to keep. */
const CLEANERS: Record<string, (bytes: Buffer, kept: Kept) => void> = {
    jpg: cleanJpeg,
    png: cleanPng,
    gif: cleanGif,
    webp: cleanWebp
};

/** More than the few bytes added to an image: its orientation and its end. */
const ADDED_BYTES = 64;

/**
 * The parts kept, one after the other. Copied at once: a list of the parts would take far more
 * memory than the image, for one made of millions of tiny parts.
 */
class Kept {
    readonly buffer: Buffer;
    length = 0;

    constructor(size: number) {
        this.buffer = Buffer.allocUnsafe(size + ADDED_BYTES);
    }

    push(...parts: Buffer[]) {
        for (const part of parts) {
            const copied = part.copy(this.buffer, this.length);
            if (copied < part.length) throw damaged('its parts take more room than the file');
            this.length += copied;
        }
    }

    bytes(): Buffer {
        return this.buffer.subarray(0, this.length);
    }
}

const damaged = (what: string) => new Error(`Damaged image: ${what}`);

const startsWith = (bytes: Buffer, text: string) =>
    bytes.toString('latin1', 0, text.length) === text;

const EXIF_HEADER = 'Exif\0\0';
/** What a browser checks of it. */
const EXIF_MARK = 'Exif\0';
const ORIENTATION_TAG = 0x0112;

/** The orientation that Exif data gives, 1 to 8; 1, upright, when it gives none. */
function orientationOf(exif: Buffer): number {
    // WebP and PNG files may leave out the header that JPEG ones have
    const tiff = startsWith(exif, EXIF_MARK) ? exif.subarray(EXIF_HEADER.length) : exif;
    const little = startsWith(tiff, 'II');
    const uint16 = (at: number) => (little ? tiff.readUInt16LE(at) : tiff.readUInt16BE(at));
    try {
        const directory = little ? tiff.readUInt32LE(4) : tiff.readUInt32BE(4);
        for (let index = 0; index < uint16(directory); index++) {
            const entry = directory + 2 + index * 12;
            if (uint16(entry) !== ORIENTATION_TAG) continue;
            const orientation = uint16(entry + 8);
            return orientation >= 1 && orientation <= 8 ? orientation : 1;
        }
    } catch {
        // Cut or made up: a browser reads no orientation in it either
    }
    return 1;
}

/** Exif data, without the header of JPEG, that holds this orientation alone. */
function exifWith(orientation: number): Buffer {
    const tiff = Buffer.alloc(26);
    tiff.write('MM', 0, 'latin1');
    tiff.writeUInt16BE(42, 2);
    tiff.writeUInt32BE(8, 4);
    // One entry: the tag, its type (a 16-bit number), how many, and its value
    tiff.writeUInt16BE(1, 8);
    tiff.writeUInt16BE(ORIENTATION_TAG, 10);
    tiff.writeUInt16BE(3, 12);
    tiff.writeUInt32BE(1, 14);
    tiff.writeUInt16BE(orientation, 18);
    return tiff;
}

const JPEG = { TEM: 0x01, RST0: 0xd0, RST7: 0xd7, SOI: 0xd8, EOI: 0xd9, SOS: 0xda } as const;
const JPEG_APP1 = 0xe1;

const isRestart = (marker: number) => marker >= JPEG.RST0 && marker <= JPEG.RST7;

/** Whether a segment draws the image: all but the comments and the application ones, save two. */
function drawsJpeg(marker: number, content: Buffer): boolean {
    if (marker === 0xe2) return startsWith(content, 'ICC_PROFILE\0');
    // Says how the colours are stored
    if (marker === 0xee) return startsWith(content, 'Adobe');
    return !(marker >= 0xe0 && marker <= 0xef) && marker !== 0xfe;
}

/** Whether a segment is a JFIF one, and whole: a decoder ignores a shorter one. */
const isJfif = (content: Buffer) => startsWith(content, 'JFIF\0') && content.length >= 14;

/** A JFIF segment without the small copy of the photo that it may hold. */
function jfifWithoutThumbnail(content: Buffer): Buffer {
    const segment = Buffer.alloc(18);
    segment.writeUInt32BE(0xffe00010);
    // The header, version and density; the size of the thumbnail stays at 0
    content.copy(segment, 4, 0, 12);
    return segment;
}

/** The Exif segment that keeps of this one the orientation alone; none for an upright image. */
function orientationSegment(content: Buffer): Buffer[] {
    const orientation = orientationOf(content);
    if (orientation === 1) return [];
    const exif = exifWith(orientation);
    const head = Buffer.from([0xff, JPEG_APP1, 0, 0]);
    head.writeUInt16BE(2 + EXIF_HEADER.length + exif.length, 2);
    return [head, Buffer.from(EXIF_HEADER, 'latin1'), exif];
}

/** The segments of a JPEG, the data of a scan with its own, up to the marker of its end. */
function* jpegSegments(bytes: Buffer) {
    let at = 2;
    while (at < bytes.length) {
        // A decoder skips what lies between two segments, and the bytes 0xff before a marker
        const first = bytes.indexOf(0xff, at);
        if (first === -1) return;
        let code = first + 1;
        while (bytes[code] === 0xff) code++;
        const marker = bytes[code];
        at = code + 1;
        // What follows the image is no part of it: phones put a video or other photos there
        if (marker === JPEG.EOI) {
            yield { marker, content: bytes.subarray(at, at), start: code - 1, end: at };
            return;
        }
        // Not a marker, the end of a file that is cut, or a marker alone
        if (!marker || marker === JPEG.SOI || marker === JPEG.TEM || isRestart(marker)) continue;

        const size = at + 2 <= bytes.length ? bytes.readUInt16BE(at) : 0;
        const content = bytes.subarray(at + 2, at + size);
        // Shorter than the size itself: a decoder goes on after it
        let end = at + Math.max(size, 2);
        if (end > bytes.length) return;
        if (marker === JPEG.SOS) end = endOfScan(bytes, end);
        yield { marker, content, start: code - 1, end };
        at = end;
    }
}

function cleanJpeg(bytes: Buffer, kept: Kept) {
    kept.push(bytes.subarray(0, 2));
    let drawn = false;
    let turned = false;
    for (const { marker, content, start, end } of jpegSegments(bytes)) {
        if (marker === JPEG.SOS) drawn = true;
        if (marker === 0xe0) {
            if (isJfif(content)) kept.push(jfifWithoutThumbnail(content));
        } else if (drawsJpeg(marker, content)) {
            kept.push(bytes.subarray(start, end));
        } else if (marker === JPEG_APP1 && startsWith(content, EXIF_MARK) && !turned) {
            kept.push(...orientationSegment(content));
            turned = true;
        }
    }
    if (!drawn) throw damaged('a JPEG without an image');
}

/** The segments that may follow the compressed data of a scan: tables, a scan, metadata. */
const followsScan = (marker: number) =>
    [0xc4, 0xcc, JPEG.SOS, 0xdb, 0xdc, 0xdd, 0xfe].includes(marker) ||
    (marker >= 0xe0 && marker <= 0xef);

/**
 * Where the compressed data that starts at `at` ends: at the end of the image, or at a segment
 * that another marker follows. Anything else that looks like a marker is damaged data, which a
 * browser skips to draw the rest.
 */
function endOfScan(bytes: Buffer, at: number): number {
    for (;;) {
        const marker = bytes.indexOf(0xff, at);
        if (marker === -1 || marker + 1 >= bytes.length) return bytes.length;
        const code = bytes[marker + 1];
        if (code === JPEG.EOI) return marker;
        if (followsScan(code) && marker + 4 <= bytes.length) {
            const size = bytes.readUInt16BE(marker + 2);
            if (size >= 2 && bytes[marker + 2 + size] === 0xff) return marker;
        }
        at = marker + (code === 0xff ? 1 : 2);
    }
}

/** The chunks that change what is drawn: the required ones, then the optional ones. */
const PNG_CHUNKS = new Set(
    (
        'IHDR PLTE IDAT IEND ' +
        'tRNS cHRM gAMA iCCP sRGB sBIT cICP mDCV cLLI bKGD hIST pHYs sPLT acTL fcTL fdAT'
    ).split(' ')
);

function pngChunk(type: string, content: Buffer): Buffer {
    const chunk = Buffer.alloc(12 + content.length);
    chunk.writeUInt32BE(content.length, 0);
    chunk.write(type, 4, 'latin1');
    content.copy(chunk, 8);
    chunk.writeUInt32BE(crc32(chunk.subarray(4, 8 + content.length)), 8 + content.length);
    return chunk;
}

function cleanPng(bytes: Buffer, kept: Kept) {
    kept.push(bytes.subarray(0, 8));
    let drawn = false;
    let turned = false;
    for (let at = 8; at + 8 <= bytes.length;) {
        const type = bytes.toString('latin1', at + 4, at + 8);
        const end = at + 12 + bytes.readUInt32BE(at);
        if (type === 'IDAT') drawn = true;
        if (PNG_CHUNKS.has(type)) {
            // A last chunk that is cut still draws the top of the image
            kept.push(bytes.subarray(at, end));
        } else if (type === 'eXIf' && !turned) {
            const orientation = orientationOf(bytes.subarray(at + 8, end - 4));
            turned = true;
            if (orientation !== 1) kept.push(pngChunk('eXIf', exifWith(orientation)));
        }
        if (type === 'IEND') break;
        at = end;
    }
    if (!drawn) throw damaged('a PNG without an image');
}

const WEBP_CHUNKS = new Set(['VP8X', 'VP8 ', 'VP8L', 'ALPH', 'ANIM', 'ANMF', 'ICCP']);
const WEBP_FRAME_CHUNKS = new Set(['VP8 ', 'VP8L', 'ALPH']);
const WEBP_IMAGES = new Set(['VP8 ', 'VP8L', 'ANMF']);
/** What comes before the chunks of an animation frame: its own header, and its place. */
const WEBP_FRAME_START = 8 + 16;
/** The bits of a VP8X chunk that announce Exif and XMP data. */
const WEBP_EXIF = 0x08;
const WEBP_XMP = 0x04;

/** The chunks of a WebP, or of one of its frames, between `at` and `limit`. */
function* webpChunks(bytes: Buffer, at: number, limit: number) {
    while (at + 8 <= limit) {
        const size = bytes.readUInt32LE(at + 4);
        // A chunk of an odd size is followed by a byte that fills it
        const end = Math.min(at + 8 + size + (size % 2), limit);
        yield { type: bytes.toString('latin1', at, at + 4), start: at, end };
        at = end;
    }
}

function cleanWebp(bytes: Buffer, kept: Kept) {
    kept.push(bytes.subarray(0, 12));
    /** Where the bits of the VP8X chunk are in the parts kept. */
    let features = 0;
    let drawn = false;
    let turned = false;
    const length = Math.min(bytes.length, 8 + bytes.readUInt32LE(4));
    for (const { type, start, end } of webpChunks(bytes, 12, length)) {
        if (WEBP_IMAGES.has(type)) drawn = true;
        const place = kept.length;
        if (type === 'ANMF') {
            kept.push(bytes.subarray(start, Math.min(start + WEBP_FRAME_START, end)));
            for (const chunk of webpChunks(bytes, start + WEBP_FRAME_START, end)) {
                if (WEBP_FRAME_CHUNKS.has(chunk.type)) {
                    kept.push(bytes.subarray(chunk.start, chunk.end));
                }
            }
            kept.buffer.writeUInt32LE(kept.length - place - 8, place + 4);
        } else if (WEBP_CHUNKS.has(type)) {
            kept.push(bytes.subarray(start, end));
            if (type === 'VP8X' && !features) {
                features = place + 8;
                kept.buffer[features] &= ~(WEBP_EXIF | WEBP_XMP);
            }
        } else if (type === 'EXIF' && features && !turned) {
            const orientation = orientationOf(bytes.subarray(start + 8, end));
            turned = true;
            if (orientation !== 1) {
                const exif = exifWith(orientation);
                const head = Buffer.from('EXIF\0\0\0\0', 'latin1');
                head.writeUInt32LE(exif.length, 4);
                kept.push(head, exif);
                kept.buffer[features] |= WEBP_EXIF;
            }
        }
    }
    if (!drawn) throw damaged('a WebP without an image');
    kept.buffer.writeUInt32LE(kept.length - 8, 4);
}

const GIF = { EXTENSION: 0x21, IMAGE: 0x2c, TRAILER: 0x3b } as const;
/** How long a frame stays, and its transparent colour. */
const GIF_CONTROL = 0xf9;
const GIF_APPLICATION = 0xff;
/** The application extensions that change what is drawn: how often it repeats, and its colours. */
const GIF_APPLICATIONS = new Set(['NETSCAPE2.0', 'ANIMEXTS1.0', 'ICCRGBG1012']);

/** The size in bytes of the colour table that a GIF announces in `flags`. */
const gifColors = (flags: number) => (flags & 0x80 ? 3 * 2 ** ((flags & 7) + 1) : 0);

function cleanGif(bytes: Buffer, kept: Kept) {
    // Header, then size of the screen, and its colours
    let at = 13 + gifColors(bytes[10]);
    kept.push(bytes.subarray(0, at));
    let drawn = false;
    while (at < bytes.length) {
        const start = at;
        const kind = bytes[at];
        let drawing = true;
        if (kind === GIF.IMAGE) {
            at += 11 + gifColors(bytes[at + 9]);
            drawn = true;
        } else if (kind === GIF.EXTENSION) {
            const label = bytes[at + 1];
            const application = bytes.toString('latin1', at + 3, at + 14);
            drawing =
                label === GIF_CONTROL ||
                (label === GIF_APPLICATION && GIF_APPLICATIONS.has(application));
            at += 2;
        } else {
            // The end of the image, or of what can be read of it
            break;
        }
        // Blocks that each start with their size, up to an empty one
        while (bytes[at]) at += 1 + bytes[at];
        at += 1;
        if (drawing) kept.push(bytes.subarray(start, at));
    }
    if (!drawn) throw damaged('a GIF without an image');
    kept.push(Buffer.from([GIF.TRAILER]));
}
