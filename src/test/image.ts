import sharp from 'sharp';
import { db } from '#lib/server/db/index.js';
import { wineImages } from '#lib/server/db/schema.js';

/** Bytes that the app recognises as a JPEG image: its signature, then `text`. */
export function jpegBytes(text: string): Buffer {
    return Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from(text)]);
}

/** A real JPEG photo that says where it was taken: its bytes hold `GPS_MARK`. */
export function photoWithPlace(): Promise<Buffer> {
    return sharp({ create: { width: 8, height: 8, channels: 3, background: 'red' } })
        .withExif({
            IFD0: { ImageDescription: GPS_MARK },
            IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '48/1 51/1 30/1' }
        })
        .jpeg()
        .toBuffer();
}

export const GPS_MARK = 'Taken at home';

/** A file named `name` that holds `bytes`, as an upload form carries it. */
export function fileOf(name: string, bytes: Buffer): File {
    return new File([new Uint8Array(bytes)], name);
}

/** Inserts the row of an image named `filename`, without writing its file. */
export async function insertImageRow(id: string, filename: string): Promise<void> {
    const now = new Date();
    await db.insert(wineImages).values({ id, filename, createdAt: now, updatedAt: now });
}
