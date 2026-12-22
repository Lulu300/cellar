import {
    countBottlesByAvailability,
    countWineShortages
} from '#lib/server/features/bottles/service.js';
import { accessCodeExists } from '#lib/server/features/settings/service.js';
import { versionedReferences } from '#lib/server/features/shared/references.js';
import { wishlistSummary } from '#lib/server/features/wishlist/service.js';
import { BottleAvailability } from '#lib/shared/bottle-availability.js';
import { CELLAR, WISHLIST } from '#lib/shared/dependencies.js';
import type { LayoutServerLoad } from './$types';

// Public data only, as the GET routes of the API give it: reads need no session (SEC-02).
export const load: LayoutServerLoad = async ({ depends, isDataRequest, locals }) => {
    depends(CELLAR, WISHLIST);
    const { version, lists } = versionedReferences();
    return {
        // The first render shows the menu and the buttons of this session (stores/auth.svelte.ts),
        // as GET /api/session and GET /api/access-code would tell it.
        authenticated: locals.session !== null,
        accessCodeSet: await accessCodeExists(),
        // The counts of the navigation, and of the link to the bottles out of the cellar
        shortageCount: countWineShortages(),
        outOfCellarCount: countBottlesByAvailability(BottleAvailability.OUT_OF_CELLAR),
        // The wishlist's count, and the wish of each wine on it for the wine pages and the bottle
        // dialog
        ...wishlistSummary(),
        // The reference lists shared by the pages, loaded once rather than by each component. A
        // reload, after each change of a bottle for example, sends only their version: +layout.ts
        // keeps the lists that the browser has, or fetches them when they changed.
        references: isDataRequest ? { version } : { version, lists }
    };
};
