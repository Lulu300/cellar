import { request } from '#lib/api/client.js';
import type { UploadedImagesDTO } from '#lib/shared/dto.js';
import { MAX_WINE_IMAGE_BYTES } from '#lib/shared/images.js';

// Keep the multipart headers bounded even for a selection of tiny files.
const MAX_BATCH_FILES = 20;

/** Keep each request within one photo's byte budget. Only count replies the server confirmed. */
export async function uploadImageBatches(
    images: File[],
    onProgress: (counts: { saved: number; failed: number }) => void
) {
    const files = images.filter((image) => image.size <= MAX_WINE_IMAGE_BYTES);
    let failed = images.length - files.length;
    let saved = 0;
    onProgress({ saved, failed });

    let next = 0;
    while (next < files.length) {
        const form = new FormData();
        let size = 0;
        for (const file of files.slice(next, next + MAX_BATCH_FILES)) {
            if (size + file.size > MAX_WINE_IMAGE_BYTES) break;
            form.append('images', file);
            size += file.size;
            next++;
        }
        const result = await request<UploadedImagesDTO>('/api/admin/upload-image', {
            method: 'POST',
            body: form
        });
        saved += result.successful.length;
        failed += result.failed.length;
        onProgress({ saved, failed });
    }
}
