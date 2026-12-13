import { m } from '#lib/paraglide/messages.js';
import { TO_DRINK, type DrinkingRank } from '#lib/shared/drinking.js';
import { anyHolds } from '#lib/shared/names.js';
import { parsePageQuery, pickEnum, type QueryParams } from '#lib/shared/schemas/bottle-list.js';
import { containerLabel } from '#lib/shared/storage.js';
import { compareText } from '#lib/utils/compare.js';
import { changedParams } from '#lib/utils/pagination.js';

/** What the page of the bottles to drink reads of a bottle, beyond what its table shows. */
export interface ToDrinkBottle {
    id: string;
    vintage: number | null;
    optimum: number | null;
    rank: DrinkingRank;
    storageCase: { name: string } | null;
    definition: {
        id: string;
        name: string;
        producer: string | null;
        colorId: string;
        color: string;
        colorHex: string;
    };
}

/** The columns of the page, in their order, which it sorts on: how urgent by default. */
export const TO_DRINK_COLUMNS = [
    'definition',
    'color',
    'vintage',
    'urgency',
    'optimum',
    'drinkBefore',
    'location'
] as const;

/** The columns of the view by wine: those, and how many bottles a row holds after the vintage. */
export const WINE_ROW_COLUMNS = [
    ...TO_DRINK_COLUMNS.slice(0, 3),
    'count',
    ...TO_DRINK_COLUMNS.slice(3)
] as const;

/** One row per bottle, or one per wine and vintage. */
const TO_DRINK_VIEWS = ['bottle', 'wine'] as const;
const TO_DRINK_RANKS: readonly ('' | DrinkingRank)[] = ['', ...TO_DRINK];

type ToDrinkChoices = {
    view: (typeof TO_DRINK_VIEWS)[number];
    // Empty for every rank or colour
    rank: '' | DrinkingRank;
    color: string;
    search: string;
};
export type ToDrinkFilters = Omit<ToDrinkChoices, 'view'>;

const DEFAULT_CHOICES: ToDrinkChoices = {
    view: 'bottle',
    rank: '',
    color: '',
    search: ''
};

/** The URL parameters of a new view or filter: a value back to its default leaves the URL. */
export const toDrinkParams = (changes: Partial<ToDrinkChoices>) =>
    changedParams(changes, DEFAULT_CHOICES);

/**
 * The view, filters, sort and page of the page, as its URL holds them
 * (`?view=wine&rank=late&color=<id>&search=&sort=optimum&dir=asc&page=2&perPage=50`), so that a
 * reload or the way back finds them. A missing or invalid value gives its default.
 */
export function readToDrinkQuery(params: QueryParams) {
    const entries = Object.fromEntries(params);
    return {
        view: pickEnum(entries.view, TO_DRINK_VIEWS, 'bottle'),
        rank: pickEnum(entries.rank, TO_DRINK_RANKS, ''),
        color: entries.color ?? '',
        search: entries.search ?? '',
        ...parsePageQuery(params, TO_DRINK_COLUMNS, 'urgency')
    };
}

/**
 * The filters of `query` that the list can show: a colour that no bottle has any more, its last
 * one drunk, has no chip to clear it, so it filters nothing.
 */
export function shownFilters<B extends ToDrinkBottle>(
    bottles: B[],
    { rank, color, search }: ToDrinkFilters
): ToDrinkFilters {
    const known = bottles.some(({ definition }) => definition.colorId === color);
    return { rank, color: known ? color : '', search };
}

/** The bottles of this rank and colour whose wine's name or producer holds the search. */
export function filterToDrink<B extends ToDrinkBottle>(
    bottles: B[],
    { rank, color, search }: ToDrinkFilters
): B[] {
    return bottles.filter(
        ({ rank: bottleRank, definition }) =>
            (!rank || bottleRank === rank) &&
            (!color || definition.colorId === color) &&
            anyHolds([definition.name, definition.producer], search)
    );
}

/**
 * The choices of the rank and colour filters, each with the number of bottles that the other
 * filters leave it, so that a choice says what it would show. Only the ranks and colours of the
 * list are offered, and the rank chosen, which its bottles may have left, so that it can be
 * cleared: the ranks the most urgent first, the colours by name.
 */
export function filterChoices<B extends ToDrinkBottle>(bottles: B[], filters: ToDrinkFilters) {
    const rankCounts = new Map<DrinkingRank, number>();
    const presentRanks = new Set<DrinkingRank>();
    const colorCounts = new Map<string, number>();
    const colorNames = new Map<string, string>();

    for (const { rank, definition } of bottles) {
        presentRanks.add(rank);
        if (!colorNames.has(definition.colorId)) {
            colorNames.set(definition.colorId, definition.color);
        }
        if (!anyHolds([definition.name, definition.producer], filters.search)) continue;
        if (!filters.color || definition.colorId === filters.color) {
            rankCounts.set(rank, (rankCounts.get(rank) ?? 0) + 1);
        }
        if (!filters.rank || rank === filters.rank) {
            colorCounts.set(definition.colorId, (colorCounts.get(definition.colorId) ?? 0) + 1);
        }
    }

    const ranks = TO_DRINK.filter((rank) => rank === filters.rank || presentRanks.has(rank)).map(
        (value) => ({ value, count: rankCounts.get(value) ?? 0 })
    );
    const colors = [...colorNames.entries()]
        .sort(([, a], [, b]) => compareText(a, b))
        .map(([value]) => ({ value, count: colorCounts.get(value) ?? 0 }));
    return { ranks, colors };
}

/** The bottles of one wine and vintage, on one row of the « by wine » view. */
export type WineRow<B extends ToDrinkBottle> = Omit<B, 'storageCase'> & {
    /** The wine and the vintage, which no bottle shares with another row. */
    id: string;
    count: number;
    bottles: B[];
    /** The cases that hold its bottles: the first two, then how many others. */
    storageCase: { name: string } | null;
};

/** Cases named in a row, by name: the first two, then « +N » for the others (« Cave1, Cave4 +1 »). */
function caseNames(cases: string[]): string {
    const named = cases.slice(0, 2).join(', ');
    return cases.length > 2
        ? m['drinking.more_cases']({ cases: named, count: cases.length - 2 })
        : named;
}

/**
 * One row per wine and vintage, in the order of the first bottle of each: given the bottles the
 * most urgent first, as the server lists them, each row takes the rank and the drinking window of
 * its most urgent bottle, the oldest optimum of its bottles, and names the cases that hold them.
 */
export function groupByWine<B extends ToDrinkBottle>(bottles: B[]): WineRow<B>[] {
    const groups = new Map<string, B[]>();
    for (const bottle of bottles) {
        const key = `${bottle.definition.id}:${bottle.vintage ?? ''}`;
        const existing = groups.get(key);
        if (existing) existing.push(bottle);
        else groups.set(key, [bottle]);
    }
    return [...groups].map(([id, group]) => {
        const cases = [...new Set(group.flatMap(({ storageCase }) => storageCase?.name ?? []))];
        const optima = group.flatMap(({ optimum }) => optimum ?? []);
        return {
            ...group[0],
            id,
            count: group.length,
            bottles: group,
            optimum: optima.length > 0 ? Math.min(...optima) : null,
            storageCase: cases.length > 0 ? { name: caseNames(cases.sort(compareText)) } : null
        };
    });
}

/** Removing filtered-out bottles must leave the ones on other pages selected. */
export function selectionScope(
    chosen: ToDrinkBottle[],
    shown: ToDrinkBottle[],
    visible: ToDrinkBottle[]
) {
    const matches = new Set(shown.map(({ id }) => id));
    const onPage = new Set(visible.map(({ id }) => id));
    const hidden = new Set<string>();
    const otherPages = new Set<string>();
    for (const { id } of chosen) {
        if (!matches.has(id)) hidden.add(id);
        else if (!onPage.has(id)) otherPages.add(id);
    }
    return { hidden, otherPages };
}

type LocatedBottle = {
    storageCase: { name: string; position: number; container: { name: string } | null } | null;
};

/** Walk the cases in the order of the storage map, unplaced bottles last. */
export function pickingOrder({ storageCase: a }: LocatedBottle, { storageCase: b }: LocatedBottle) {
    if (!a || !b) return Number(!a) - Number(!b);
    return (
        compareText(
            containerLabel(a.container?.name ?? ''),
            containerLabel(b.container?.name ?? '')
        ) ||
        a.position - b.position ||
        a.name.localeCompare(b.name, undefined, { numeric: true })
    );
}
