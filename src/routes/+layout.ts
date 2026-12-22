import { currentReferences } from '#lib/stores/references.js';
import type { LayoutLoad } from './$types';

export const load: LayoutLoad = async ({ data, fetch }) => {
    // Null, whatever its type says, on the error page of a page that the server no longer has
    if (!data) return data;
    return { ...data, references: await currentReferences(data.references, fetch) };
};
