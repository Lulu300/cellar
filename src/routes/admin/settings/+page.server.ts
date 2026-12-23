import { getBarcodeSettings } from '#lib/server/features/barcode/service.js';
import { getSingleTokenView } from '#lib/server/features/mcp/single-token.js';
import { getSettings } from '#lib/server/features/settings/service.js';
import { redirectWithoutSession } from '#lib/server/session.js';
import { ADMIN_SETTINGS } from '#lib/shared/dependencies.js';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = ({ depends, locals }) => {
    // Not only the layout's: SvelteKit can run a page load without it.
    redirectWithoutSession(locals);
    depends(ADMIN_SETTINGS);
    return {
        settings: getSettings(),
        barcodeSettings: getBarcodeSettings(),
        mcpToken: getSingleTokenView()
    };
};
