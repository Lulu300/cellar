import { browser } from '$app/env';
import { error } from '@sveltejs/kit';
import type { ReferencesDTO, VersionedReferencesDTO } from '#lib/shared/dto.js';

/** The lists that this browser received last. Never set on the server, which every visitor shares. */
let known: VersionedReferencesDTO | undefined;

/**
 * The reference lists for the root layout. A page rendered by the server comes with them. A reload
 * of the data gives only their `version`: they are fetched again only when it is not the one this
 * browser has, whoever changed them.
 */
export async function currentReferences(
    { version, lists }: { version: string; lists?: ReferencesDTO },
    fetch: typeof globalThis.fetch
): Promise<ReferencesDTO> {
    if (lists) {
        if (browser) known = { version, lists };
        return lists;
    }
    if (known?.version === version) return known.lists;
    const response = await fetch('/references');
    // As when the data of the page cannot be reloaded, rather than lists known to be out of date
    if (!response.ok) error(response.status);
    // With their own version: they may have changed again since `version` was read.
    const latest: VersionedReferencesDTO = await response.json();
    if (browser) known = latest;
    return latest.lists;
}
