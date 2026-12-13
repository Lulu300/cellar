import type { DefinitionDTO } from '#lib/shared/dto.js';
import { folded } from '#lib/shared/names.js';
import { containerLabel } from '#lib/shared/storage.js';

type Wine = Pick<DefinitionDTO, 'id' | 'name' | 'producer' | 'color' | 'appellationName'>;
type Named = { id: string; name: string };

const joined = (...parts: string[]) => parts.filter(Boolean).join(' · ');

/** Qualify only names the search treats as equal. An id breaks ties left by the qualifier. */
function distinguish<T extends Named>(rows: T[], detail: (row: T) => string) {
    const key = (row: T) => folded(row.name.trim());
    const names = Map.groupBy(rows, key);
    const qualified = rows.map((row) => {
        const qualifier = names.get(key(row))!.length > 1 ? detail(row) : '';
        return { ...row, name: joined(row.name, qualifier), qualifier };
    });
    const labels = Map.groupBy(qualified, key);
    return qualified.map((row) => {
        const matches = labels.get(key(row))!;
        if (matches.length === 1) return row;
        const prefix = row.id.slice(0, 8);
        const shared = matches.some(({ id }) => id !== row.id && id.startsWith(prefix));
        const suffix = `#${shared ? row.id : prefix}`;
        return {
            ...row,
            name: joined(row.name, suffix),
            qualifier: joined(row.qualifier, suffix)
        };
    });
}

export function wineOptions(rows: Wine[]) {
    const wines = rows.map(({ id, name, producer, color, appellationName }) => ({
        id,
        name: producer ? `${name} - ${producer}` : name,
        color,
        appellationName
    }));
    return distinguish(wines, (wine) => joined(wine.color, wine.appellationName));
}

export function caseOptions<T extends Named & { containerId: string }>(
    cases: T[],
    containers: Named[]
) {
    const labels = new Map(containers.map(({ id, name }) => [id, containerLabel(name)]));
    return distinguish(cases, ({ containerId }) => labels.get(containerId) ?? containerId);
}

/** The filter only offers cases that still hold a bottle after the edit. */
export function caseFilterAfterLoad(filter: string, cases: { id: string }[]) {
    if (filter === 'none' || cases.some(({ id }) => id === filter)) return filter;
    return 'all';
}
