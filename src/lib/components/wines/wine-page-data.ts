import { preloadData } from '$app/navigation';
import type { WineFormSource } from '#lib/components/forms/form-sources.js';
import type { ListedBottleDTO } from '#lib/shared/dto.js';

/** What the dialogs of the wine list read of the page of a wine. */
type WinePage = {
    wineDefinition: WineFormSource;
    bottles: ListedBottleDTO[];
    photos: { imageId: string; url: string }[];
};

let request = 0;

/**
 * The data of the public page of a wine, for the dialogs that need more than the wine list holds.
 * Null when it cannot be loaded, such as without a network or for a wine deleted meanwhile.
 */
export async function loadWinePage(id: string): Promise<WinePage | null> {
    try {
        // SvelteKit otherwise reuses the last preload, even if another tab changed the wine.
        const result = await preloadData(`/wines/${encodeURIComponent(id)}?details=${++request}`);
        const loaded = result.type === 'loaded' && result.data.wineDefinition?.id === id;
        return loaded ? (result.data as WinePage) : null;
    } catch {
        return null;
    }
}
