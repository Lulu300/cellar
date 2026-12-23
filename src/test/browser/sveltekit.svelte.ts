import { onMount } from 'svelte';
import { vi } from 'vitest';
import type { AfterNavigate } from '$app/navigation';
import type { ReferencesDTO } from '#lib/shared/dto.js';

// What the components import from $app/state and $app/navigation. SvelteKit's own modules need the
// app that its client starts, which a component alone does not have. setup.ts puts these in their
// place, and enhance.ts in that of $app/forms.

const noReferences = (): ReferencesDTO => ({
    wineTypes: [],
    wineColors: [],
    wineClassifications: [],
    wineFormats: [],
    countries: [],
    regions: [],
    origins: [],
    producers: []
});

/** The data of the root +layout.server.ts, with a session. */
const layoutData = () => ({
    authenticated: true,
    accessCodeSet: true,
    shortageCount: 0,
    outOfCellarCount: 0,
    wishCount: 0,
    wishedWines: {},
    references: noReferences()
});

/**
 * The page around the component. As in SvelteKit, only a new value shows: a test writes
 * `page.data = { ...page.data, … }`. A login or logout in a test wins over `authenticated` until the
 * end of its file (stores/auth.svelte.ts).
 */
class Page {
    url = $state.raw(new URL('/', location.href));
    route = $state.raw<{ id: string | null }>({ id: null });
    params = $state.raw<Record<string, string>>({});
    status = $state.raw(200);
    data = $state.raw<ReturnType<typeof layoutData> & Record<string, unknown>>(layoutData());
}

export const page = new Page();

export const navigation = {
    goto: vi.fn(async () => {}),
    invalidate: vi.fn(async () => {}),
    invalidateAll: vi.fn(async () => {}),
    preloadData: vi.fn(async () => ({ type: 'loaded', status: 200, data: {} })),
    beforeNavigate: vi.fn(),
    /** SvelteKit calls it when the component mounts too. */
    afterNavigate: vi.fn((callback: (navigation: AfterNavigate) => void) =>
        onMount(() => callback({ type: 'enter', from: null, to: null } as unknown as AfterNavigate))
    )
};

export function resetSvelteKit() {
    const { url, route, params, status, data } = new Page();
    Object.assign(page, { url, route, params, status, data });
}
