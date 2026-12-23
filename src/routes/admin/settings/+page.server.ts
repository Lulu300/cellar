import { getBarcodeSettings } from '#lib/server/features/barcode/service.js';
import { listMcpTokens } from '#lib/server/features/mcp/tokens.js';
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
        mcpTokens: listMcpTokens()
    };
};
