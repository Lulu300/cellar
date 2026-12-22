import { request } from '#lib/api/client.js';
import type { CleanedImagesDTO } from '#lib/shared/dto.js';

/** Cleans every stored image, a few per request. Only counts what the server confirmed. */
export async function cleanImages(
    onProgress: (progress: { processed: number; total: number; cleaned: number }) => void
): Promise<CleanedImagesDTO['left']> {
    const left: CleanedImagesDTO['left'] = [];
    let cleaned = 0;
    let after: string | undefined;
    do {
        const result = await request<CleanedImagesDTO>('/api/admin/clean-images', {
            method: 'POST',
            json: { after }
        });
        cleaned += result.cleaned;
        left.push(...result.left);
        onProgress({ processed: result.processed, total: result.total, cleaned });
        after = result.next ?? undefined;
    } while (after !== undefined);
    return left;
}
