import sharp from 'sharp';
import { describe, expect, it, vi } from 'vitest';
import { jpegBytes } from '../../../../test/image';
import { withoutMetadata } from './metadata';

type Format = 'jpeg' | 'png' | 'webp';

/** What a phone writes: the place, the device, a text, turned a quarter (6) as Exif says. */
const PRIVATE = ['48/1 51/1 30/1', 'PhoneMaker', 'Chez Alice'];
const exif = {
    IFD0: { Make: 'PhoneMaker', ImageDescription: 'Chez Alice' },
    IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '48/1 51/1 30/1' }
};
const xmp = '<x:xmpmeta xmlns:x="adobe:ns:meta/"><gps>Chez Alice</gps></x:xmpmeta>';

/** Noise, so that the compressed data holds every byte, the ones that look like markers too. */
function picture() {
    const [width, height] = [61, 40];
    const noise = Buffer.alloc(width * height * 3).map((_, i) => (i * 7919 + i ** 2) % 256);
    return sharp(noise, { raw: { width, height, channels: 3 } });
}

const photo = (format: Format, orientation: number, options = {}) =>
    picture()
        .withMetadata({ orientation })
        .withExifMerge(exif)
        .withIccProfile('p3')
        .withXmp(xmp)
        .toFormat(format, options)
        .toBuffer();

const pixels = (bytes: Buffer) => sharp(bytes, { animated: true }).raw().toBuffer();

const frame = (background: string) =>
    sharp({ create: { width: 16, height: 16, channels: 3, background } })
        .png()
        .toBuffer();
const frames = async () => [await frame('red'), await frame('blue')];

function insert(bytes: Buffer, at: number, ...added: Buffer[]) {
    return Buffer.concat([bytes.subarray(0, at), ...added, bytes.subarray(at)]);
}

describe('withoutMetadata', () => {
    it.each<[Format, object]>([
        ['jpeg', {}],
        ['jpeg', { progressive: true, chromaSubsampling: '4:4:4' }],
        ['png', {}],
        ['webp', {}],
        ['webp', { lossless: true }]
    ])(
        'keeps the picture, colours and orientation of a %s photo %o, no more',
        async (format, options) => {
            const bytes = await photo(format, 6, options);
            const before = await sharp(bytes).metadata();
            expect(before.exif!.includes('PhoneMaker')).toBe(true);
            expect(before.xmp).toBeDefined();

            const cleaned = withoutMetadata(bytes);

            const after = await sharp(cleaned).metadata();
            expect(await pixels(cleaned)).toEqual(await pixels(bytes));
            expect(after.icc).toEqual(before.icc);
            expect(after.orientation).toBe(6);
            expect(after.exif!.length).toBeLessThan(40);
            expect(after.xmp).toBeUndefined();
            for (const text of PRIVATE) expect(cleaned.includes(text)).toBe(false);
            // Nothing left to remove
            expect(withoutMetadata(cleaned)).toEqual(cleaned);
        }
    );

    it.each<Format>(['jpeg', 'png', 'webp'])(
        'leaves no Exif data in an upright %s',
        async (format) => {
            const cleaned = withoutMetadata(await photo(format, 1));

            expect((await sharp(cleaned).metadata()).exif).toBeUndefined();
            expect(cleaned.includes(Buffer.from(format === 'png' ? 'eXIf' : 'Exif'))).toBe(false);
        }
    );

    it('drops what a phone adds after a JPEG, such as a video or a second photo with its place', async () => {
        const bytes = await photo('jpeg', 1);
        const cleaned = withoutMetadata(Buffer.concat([bytes, bytes, Buffer.from('ftypmp42')]));

        expect(cleaned).toEqual(withoutMetadata(bytes));
        expect(cleaned.subarray(-2)).toEqual(Buffer.from([0xff, 0xd9]));
    });

    it('reads a JPEG with fill bytes, a comment and stray bytes between its segments', async () => {
        const bytes = await photo('jpeg', 1);
        const comment = Buffer.from([0xff, 0xff, 0xff, 0xfe, 0, 7, ...Buffer.from('Alice')]);

        const cleaned = withoutMetadata(insert(bytes, 2, comment, Buffer.from([1, 2, 3])));

        expect(cleaned.includes('Alice')).toBe(false);
        expect(await pixels(cleaned)).toEqual(await pixels(bytes));
    });

    it('drops the comments of a GIF, and keeps its frames, their delays and how often it repeats', async () => {
        const bytes = await sharp(await frames(), { join: { animated: true } })
            .gif({ loop: 3, delay: [100, 200] })
            .toBuffer();
        const colors = bytes[10] & 0x80 ? 3 * 2 ** ((bytes[10] & 7) + 1) : 0;
        const comment = Buffer.from([0x21, 0xfe, 5, ...Buffer.from('Alice'), 0]);
        const application = Buffer.from('\x21\xff\x0bXMP DataXMP\x05Alice\0', 'latin1');
        const tagged = insert(bytes, 13 + colors, comment, application);
        const { pages, loop, delay } = await sharp(tagged, { animated: true }).metadata();
        expect({ pages, loop, delay }).toEqual({ pages: 2, loop: 3, delay: [100, 200] });

        const cleaned = withoutMetadata(Buffer.concat([tagged, Buffer.from('Alice')]));

        expect(cleaned.includes('Alice')).toBe(false);
        expect(await sharp(cleaned, { animated: true }).metadata()).toMatchObject({
            pages,
            loop,
            delay
        });
        expect(await pixels(cleaned)).toEqual(await pixels(bytes));
    });

    it('keeps what can be seen of a photo cut short, without its place', async () => {
        for (const format of ['jpeg', 'png', 'webp'] as const) {
            const bytes = await photo(format, 1);
            // Within the picture, or the metadata that WebP puts after it
            const cleaned = withoutMetadata(bytes.subarray(0, -10));
            // An end added to a JPEG would change how a browser fills its missing part
            if (format === 'jpeg') expect(cleaned.subarray(-9)).toEqual(bytes.subarray(-19, -10));

            for (const text of PRIVATE) expect(cleaned.includes(text)).toBe(false);
            expect(cleaned.length).toBeGreaterThan(bytes.length / 3);
        }
    });

    it('draws a JPEG with damaged data as before, up to its end', async () => {
        const bytes = await photo('jpeg', 1);
        const scan = bytes.lastIndexOf(Buffer.from([0xff, 0xda]));
        // An unknown marker, then one of metadata with a size that leads nowhere
        for (const code of [0x3c, 0xe1, 0xc4]) {
            const damaged = Buffer.from(bytes);
            damaged.set([0xff, code, 0, 9], scan + 200);
            const cleaned = withoutMetadata(damaged);

            expect(cleaned.subarray(-(bytes.length - scan))).toEqual(damaged.subarray(scan));
            expect(cleaned.includes('Chez Alice')).toBe(false);
        }
    });

    it('drops the small copy of the photo in a JFIF segment, and reads on after a wrong size', async () => {
        const bytes = withoutMetadata(await photo('jpeg', 1));
        const jfif = Buffer.from(
            '\xff\xe0\0\x16JFIF\0\x01\x02\0\0\x48\0\x48\x01\x02Thumb!',
            'latin1'
        );
        const wrongSize = Buffer.from([0xff, 0xe5, 0, 0]);
        const text = Buffer.from('\xff\xe1\0\x07Alice', 'latin1');

        const cleaned = withoutMetadata(insert(bytes, 2, jfif, wrongSize, text));

        expect(cleaned.includes('Thumb!')).toBe(false);
        expect(cleaned.includes('Alice')).toBe(false);
        expect((await sharp(cleaned).metadata()).density).toBe(72);
        expect(await pixels(cleaned)).toEqual(await pixels(bytes));
    });

    it('ignores JFIF segments cut short, however many', async () => {
        const bytes = withoutMetadata(await photo('jpeg', 1));
        const short = Buffer.from('\xff\xe0\0\x07JFIF\0', 'latin1');

        expect(withoutMetadata(insert(bytes, 2, ...Array(20).fill(short)))).toEqual(bytes);
    });

    it('drops the metadata inside the frames of an animated WebP', async () => {
        const bytes = await sharp(await frames(), { join: { animated: true } })
            .webp({ loop: 3, delay: [100, 200], lossless: true })
            .toBuffer();
        const frame = bytes.indexOf('ANMF');
        const end = frame + 8 + bytes.readUInt32LE(frame + 4);
        const tagged = insert(bytes, end, Buffer.from('XMP \x06\0\0\0Alice!', 'latin1'));
        tagged.writeUInt32LE(end - frame - 8 + 14, frame + 4);
        tagged.writeUInt32LE(tagged.length - 8, 4);

        const cleaned = withoutMetadata(tagged);

        expect(cleaned).toEqual(withoutMetadata(bytes));
        expect(cleaned.includes('Alice')).toBe(false);
        expect(await pixels(cleaned)).toEqual(await pixels(bytes));
        const { pages, loop, delay } = await sharp(cleaned, { animated: true }).metadata();
        expect({ pages, loop, delay }).toEqual({ pages: 2, loop: 3, delay: [100, 200] });
    });

    it('returns a file it cannot follow as it is, and never fails, wherever a photo is cut', async () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        const damaged = jpegBytes('label');
        expect(withoutMetadata(damaged)).toBe(damaged);
        expect(warn).toHaveBeenCalledOnce();
        const text = Buffer.from('not an image');
        expect(withoutMetadata(text)).toBe(text);

        for (const format of ['jpeg', 'png', 'webp'] as const) {
            const bytes = await photo(format, 6);
            for (let end = 0; end < bytes.length; end += 7) {
                expect(withoutMetadata(bytes.subarray(0, end)).length).toBeLessThanOrEqual(
                    end + 64
                );
            }
        }
        warn.mockRestore();
    });
});
