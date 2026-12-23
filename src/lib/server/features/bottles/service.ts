import type { Tx } from '#lib/server/db/connection.js';
import { db } from '#lib/server/db/index.js';
import type { WineBottle } from '#lib/server/db/schema.js';
import { takeNextBarcodes } from '#lib/server/features/barcode/service.js';
import { existingCase, keepingCasesWithinCapacity } from '#lib/server/features/storage/service.js';
import { NotFoundError, ValidationError } from '#lib/server/http/errors.js';
import type { BottleChanges, BottleInput, CaseAllocation } from '#lib/shared/schemas/bottle.js';
import { BottleAvailability } from '#lib/shared/bottle-availability.js';
import {
    drinkingRank,
    endsBeforeStart,
    monthOf,
    TO_DRINK,
    type DrinkingDates,
    type Month
} from '#lib/shared/drinking.js';
import { LONG_TEXT_MAX_LENGTH } from '#lib/shared/schemas/common.js';
import { anyHolds } from '#lib/shared/names.js';
import type {
    AdminBottleQuery,
    BottleSortColumn,
    SortDirection
} from '#lib/shared/schemas/bottle-list.js';
import { bottleSortText } from '#lib/utils/bottle-sort.js';
import { compareUrgency } from './drink-soon';
import { compareText, compareValues } from '#lib/utils/compare.js';
import { ADMIN_PER_PAGE, clampPage } from '#lib/utils/pagination.js';
import {
    type BottleFilters,
    bottlePageIds,
    bottleSearchKeys,
    bottlesInOrder,
    bottlesMatchingBarcode,
    bottleTextKeys,
    countBottlesByAvailability,
    deleteBottle,
    deleteBottles,
    findBottles,
    findBottlesWithDefinitions,
    formatName,
    insertBottle,
    listAvailableBottlesWithDrinkingDates,
    listBottlesInCase,
    listBottlesNotConsumed,
    listBottlesWithDefinitions,
    listBottlesWithoutDefinitions,
    listCaseDrinkingDates,
    listLabelsOutsideCase,
    updateBottle
} from './repository';
import {
    type AdminBottleFilters,
    adminBottleKeys,
    adminBottleRows,
    adminBottleWineNames,
    bottleVintages,
    countAdminBottles,
    listBottlesForAdmin
} from './repository-admin';
import { cellarStatistics, countWineShortages, winesBelowTarget } from './repository-statistics';

export {
    type BottleFilters,
    bottleSearchKeys,
    bottlesInOrder,
    bottlesMatchingBarcode,
    countBottlesByAvailability,
    countWineShortages,
    findBottlesWithDefinitions,
    listCaseDrinkingDates,
    listBottlesForAdmin,
    listBottlesNotConsumed,
    listBottlesWithDefinitions,
    listBottlesWithoutDefinitions
};

/** A bottle with the name of its format. */
export type WineBottleWithFormat = WineBottle & { format: string };

type ConsumptionFields = Pick<WineBottle, 'availability' | 'consumedDate'>;

/**
 * Only a consumed bottle has a consumption date. A consumed bottle keeps its case, as one out of
 * the cellar does, without taking a place there: put back in the cellar, it goes back to it.
 */
function withConsumptionRule<Bottle extends ConsumptionFields>(bottle: Bottle): Bottle {
    return bottle.availability === BottleAvailability.CONSUMED
        ? bottle
        : { ...bottle, consumedDate: null };
}

/** `notes` followed by `note` on a new line, or `note` alone when there are no notes. */
function withNote(notes: string | null, note: string): string {
    return notes?.trim() ? `${notes}\n${note}` : note;
}

/**
 * What to write on `bottle`: `changes`, `addedNote` after its notes once changed, and the
 * consumption date that the consumption rule gives it once changed. Its case goes with them, the
 * one it has when `changes` leaves it: the capacity check reads it there, so that a bottle put back
 * in the cellar counts in the case it kept.
 */
function changesFor(
    bottle: WineBottle,
    changes: BottleChanges,
    addedNote: string | null
): BottleChanges {
    const changed = { ...bottle, ...changes };
    const { consumedDate } = withConsumptionRule(changed);
    return {
        ...changes,
        storageCaseId: changed.storageCaseId,
        consumedDate,
        ...(addedNote && { notes: withNote(changed.notes, addedNote) })
    };
}

/** Refuses (422) a manual barcode for several bottles, which cannot all have it. */
function checkBarcodeForOneBottle(barcode: string | null | undefined, count: number): void {
    if (barcode && count > 1) {
        throw new ValidationError(
            'barcode_for_one_bottle',
            'A barcode can only be given to a single bottle'
        );
    }
}

type DrinkingWindow = Pick<DrinkingDates, 'drinkFrom' | 'drinkBefore'>;

/**
 * Refuses (422) the bottles whose drinking window would end before it starts, naming each with
 * its window: by its id, new bottles without one. A PATCH may change only one end, so the window
 * checked is the one the bottle would have once written.
 */
function checkDrinkingWindows(bottles: (DrinkingWindow & { id?: string })[]): void {
    const reversed = bottles
        .filter(endsBeforeStart)
        .map(({ id, drinkFrom, drinkBefore }) => ({ id, drinkFrom, drinkBefore }));
    if (reversed.length > 0) {
        throw new ValidationError(
            'window_ends_before_start',
            `The drinking window of ${reversed.length} bottle(s) ends before it starts`,
            { bottles: reversed }
        );
    }
}

/**
 * Creates `quantity` bottles, all or none: a failed insert, a barcode out of range or a case
 * without room for them creates none. A barcode given goes on a single bottle, whatever the
 * settings. Without one, each available bottle takes the next automatic barcode, as in the CSV
 * import: a bottle out of the cellar or consumed has no label to scan.
 */
export function createBottles(
    data: BottleInput,
    quantity: number,
    allocations?: CaseAllocation[]
): WineBottleWithFormat[] {
    const bottle = withConsumptionRule(data);
    checkBarcodeForOneBottle(bottle.barcode, quantity);
    checkDrinkingWindows([bottle]);
    const groups = allocations ?? [{ caseId: bottle.storageCaseId, quantity }];
    const destinations = groups.flatMap(({ caseId, quantity }) =>
        Array.from({ length: quantity }, () => caseId)
    );
    return keepingCasesWithinCapacity(destinations, db, (tx) => {
        const takesNextBarcodes =
            !bottle.barcode && bottle.availability === BottleAvailability.AVAILABLE;
        const barcodes = takesNextBarcodes ? takeNextBarcodes(quantity, tx) : null;
        const inserted = destinations.map((storageCaseId, i) =>
            insertBottle(
                { ...bottle, storageCaseId, barcode: barcodes ? barcodes[i] : bottle.barcode },
                tx
            )
        );
        // Once inserted, which refuses a format that does not exist.
        const format = formatName(bottle.formatId, tx);
        return inserted.map((row) => ({ ...row, format }));
    });
}

/**
 * The bottles of `ids`, by id. Throws a NotFoundError naming them when some do not exist, so that a
 * write of several bottles changes none.
 */
function existingBottles(ids: string[], tx: Tx): Map<string, WineBottle> {
    const found = new Map(findBottles(ids, tx).map((bottle) => [bottle.id, bottle]));
    const missing = ids.filter((id) => !found.has(id));
    if (missing.length > 0) {
        // The message names a few, for the logs; the details name them all, for the client.
        const named = missing.slice(0, 10).join(', ');
        const more = missing.length > 10 ? ` and ${missing.length - 10} more` : '';
        throw new NotFoundError(`No bottle with the id ${named}${more}`, { ids: missing });
    }
    return found;
}

/**
 * Sets the fields of `changes` on each bottle of `ids`, all or none, adds `addedNote` after their
 * notes, and leaves their other fields as they are; returns the bottles changed, once each, in the
 * order of `ids`. Throws, writing nothing:
 * - NotFoundError, naming them, when some of the bottles do not exist;
 * - ValidationError when it gives one manual barcode to several bottles, which cannot all have it;
 * - ValidationError, naming them, when the drinking window of some bottles would end before it
 *   starts;
 * - ValidationError, naming them, when `addedNote` would make the notes of some bottles longer than
 *   notes may be: cutting them would lose the end of the note without a word;
 * - CaseFullError when it would put one more available bottle in a case that has no room left.
 */
export function updateBottles(
    ids: string[],
    changes: BottleChanges,
    addedNote: string | null = null
): WineBottleWithFormat[] {
    const uniqueIds = [...new Set(ids)];
    checkBarcodeForOneBottle(changes.barcode, uniqueIds.length);
    return db.transaction((tx) => {
        const found = existingBottles(uniqueIds, tx);
        const writes = uniqueIds.map((id) => ({
            id,
            fields: changesFor(found.get(id)!, changes, addedNote)
        }));
        checkDrinkingWindows(
            writes.map(({ id, fields }) => {
                const { drinkFrom, drinkBefore } = { ...found.get(id)!, ...fields };
                return { id, drinkFrom, drinkBefore };
            })
        );
        const tooLong = writes
            .filter(({ fields }) => (fields.notes?.length ?? 0) > LONG_TEXT_MAX_LENGTH)
            .map(({ id }) => id);
        if (tooLong.length > 0) {
            throw new ValidationError(
                'notes_too_long',
                `The note does not fit after the notes of ${tooLong.length} bottle(s): notes hold ${LONG_TEXT_MAX_LENGTH} characters at most`,
                { ids: tooLong, bottles: tooLong.length, maximum: LONG_TEXT_MAX_LENGTH }
            );
        }
        const formats = new Map<string, string>();
        return keepingCasesWithinCapacity(
            writes.map(({ fields }) => fields.storageCaseId),
            tx,
            (tx) =>
                writes.map(({ id, fields }) => {
                    const bottle = updateBottle(id, fields, tx)!;
                    const format = formats.get(bottle.formatId) ?? formatName(bottle.formatId, tx);
                    formats.set(bottle.formatId, format);
                    return { ...bottle, format };
                })
        );
    });
}

export interface BottlePageRequest {
    availabilities: BottleAvailability[];
    sort: BottleSortColumn;
    direction: SortDirection;
    /** From 1. */
    page: number;
    perPage: number;
}

/**
 * One page of the bottles of these availabilities, with how many there are and how many pages
 * they fill. A page past the last gives the last: bottles leave a list when their status changes.
 * SQLite sorts dates and prices directly. For text, sort only the keys with the browser's
 * comparator so that capitals and accents keep their place.
 */
export function listBottlePage({
    availabilities,
    sort,
    direction,
    page,
    perPage
}: BottlePageRequest) {
    const byValue = sort === 'purchaseDate' || sort === 'consumedDate' || sort === 'purchasePrice';
    const keys = byValue ? null : bottleTextKeys(availabilities, sort);
    const total = keys?.length ?? countBottlesByAvailability(...availabilities);
    const pageCount = Math.max(1, Math.ceil(total / perPage));
    const current = Math.min(page, pageCount);
    const offset = (current - 1) * perPage;
    const ids = byValue
        ? bottlePageIds(availabilities, sort, direction, perPage, offset)
        : keys!
              .sort((a, b) =>
                  compareValues(bottleSortText(a.value), bottleSortText(b.value), direction)
              )
              .slice(offset, offset + perPage);
    return { bottles: bottlesInOrder(ids), total, page: current, pageCount };
}

/**
 * The bottles that the search of the admin table finds, in its order. SQLite cannot compare
 * without accents, so the names are read here, once per wine rather than per bottle.
 */
function searchAdminBottles(search: string, filters: AdminBottleFilters) {
    const wines = new Set(
        adminBottleWineNames()
            .filter(({ name, producer, appellation, region, country }) =>
                anyHolds([name, producer, appellation, region, country], search)
            )
            .map(({ id }) => id)
    );
    return adminBottleKeys(filters)
        .all()
        .filter(
            ({ definitionId, vintage, barcode }) =>
                wines.has(definitionId) || anyHolds([vintage?.toString(), barcode], search)
        );
}

/**
 * One page of the admin table, consumed bottles included, with how many bottles the search and
 * filters leave and how many there are. A page past the last gives the last: a deletion can empty
 * the page shown.
 */
export function listAdminBottlePage(
    { search, format, vintage, availability }: AdminBottleQuery,
    page: number
) {
    const filters: AdminBottleFilters = {
        formatId: format || undefined,
        vintage: vintage ? Number(vintage) : undefined,
        availability: availability || undefined
    };
    const found = search.trim() ? searchAdminBottles(search, filters) : null;
    const total = found?.length ?? countAdminBottles(filters);
    const current = clampPage(page, total, ADMIN_PER_PAGE);
    const offset = (current - 1) * ADMIN_PER_PAGE;
    const shown = found
        ? found.slice(offset, offset + ADMIN_PER_PAGE)
        : adminBottleKeys(filters).limit(ADMIN_PER_PAGE).offset(offset).all();
    return {
        items: adminBottleRows(shown),
        page: current,
        total,
        totalBottles: countAdminBottles(),
        vintages: bottleVintages()
    };
}

/** The bottles that the case holds, with their wine. Throws a NotFoundError for an unknown case. */
export function listCaseBottles(caseId: string) {
    existingCase(caseId);
    return listBottlesInCase(caseId);
}

/** Enough of an id to notice that a barcode, which names one bottle, went to another. */
const ID_END_LENGTH = 4;

/** The rows of a table that others refer to by position, each once. */
function sharedRows<Row>() {
    const rows: Row[] = [];
    const positions = new Map<string, number>();
    return {
        rows,
        position(id: string, row: Row): number {
            const known = positions.get(id);
            if (known !== undefined) return known;
            positions.set(id, rows.length);
            return rows.push(row) - 1;
        }
    };
}

/**
 * What counting the case takes: the bottles it holds, as listCaseBottles gives them, and every
 * other label of the cellar, those of drunk bottles too, so that each scan is recognised without
 * another request. There can be thousands of labels: each is a row of values, which gives its wine
 * and its case by their position in `wines` and `cases`. Of its id, only the end: random, whole ids
 * would be most of the compressed answer. Throws a NotFoundError for an unknown case.
 */
export function caseInventory(caseId: string) {
    const bottles = listCaseBottles(caseId);
    const wines = sharedRows<{ name: string; producer: string | null; color: string }>();
    const cases = sharedRows<{ id: string; name: string }>();
    const labels = listLabelsOutsideCase(caseId).map(
        ({ id, barcode, vintage, format, availability, storageCaseId, caseName, ...bottle }) => {
            const { definitionId, wine: name, producer, color } = bottle;
            const wine = wines.position(definitionId, { name, producer, color });
            const place =
                storageCaseId === null
                    ? null
                    : cases.position(storageCaseId, { id: storageCaseId, name: caseName! });
            return [
                barcode,
                id.slice(-ID_END_LENGTH),
                vintage,
                wine,
                format,
                place,
                availability
            ] as const;
        }
    );
    return { bottles, wines: wines.rows, cases: cases.rows, labels };
}

/**
 * The bottles in the cellar that the page « À boire » lists in the month `now`, each with its rank:
 * those whose end has passed, then this month's, this year's, those whose optimum year has come,
 * then those ready to drink; by deadline within a rank, then by wine, vintage and id. The banner
 * keeps the ranks of SOON. A bottle drunk or taken out leaves the list, its dates kept.
 */
export function listBottlesToDrink(now: Month = monthOf(new Date())) {
    return listAvailableBottlesWithDrinkingDates()
        .flatMap((bottle) => {
            const rank = drinkingRank(bottle, now);
            return rank !== null && TO_DRINK.includes(rank) ? [{ ...bottle, rank }] : [];
        })
        .sort((a, b) => compareUrgency(a, b, now));
}

/** updateBottles for one bottle. */
export function updateWineBottle(id: string, changes: BottleChanges): WineBottleWithFormat {
    return updateBottles([id], changes)[0];
}

export function deleteWineBottle(id: string): void {
    if (!deleteBottle(id)) throw new NotFoundError('Wine bottle not found');
}

/**
 * Deletes the bottles of `ids`, all or none, and returns their ids, once each: a NotFoundError
 * names those that do not exist.
 */
export function deleteBottlesById(ids: string[]): string[] {
    const uniqueIds = [...new Set(ids)];
    db.transaction((tx) => {
        existingBottles(uniqueIds, tx);
        deleteBottles(uniqueIds, tx);
    });
    return uniqueIds;
}

export async function getStatistics() {
    const { valueStats, totalStats, ...lists } = await cellarStatistics();
    return { ...lists, valueStats: valueStats[0], totalStats: totalStats[0] };
}

/**
 * The wines below their target quantity, with how far below, the largest shortage first, then by
 * name. The target is above the number of bottles, so it is at least 1.
 */
export async function getWineShortages() {
    return (await winesBelowTarget())
        .map((wine) => {
            const shortage = wine.targetQuantity - wine.currentCount;
            return {
                ...wine,
                shortage,
                shortagePercentage: Math.round((shortage / wine.targetQuantity) * 100),
                fulfillmentPercentage: Math.round((wine.currentCount / wine.targetQuantity) * 100)
            };
        })
        .sort((a, b) => b.shortage - a.shortage || compareText(a.name, b.name));
}
