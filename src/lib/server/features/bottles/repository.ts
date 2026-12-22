import {
    and,
    asc,
    count,
    desc,
    eq,
    gte,
    inArray,
    isNotNull,
    isNull,
    lte,
    ne,
    or,
    sql
} from 'drizzle-orm';
import type { Tx } from '#lib/server/db/connection.js';
import { db } from '#lib/server/db/index.js';
import { namingMissingReferences } from '#lib/server/db-errors.js';
import {
    appellations,
    countries,
    origins,
    producers,
    regions,
    storageCases,
    storageContainers,
    wineBottles,
    wineClassifications,
    wineColors,
    wineDefinitions,
    wineFormats,
    wineTypes,
    type NewWineBottle,
    type WineBottle
} from '#lib/server/db/schema.js';
import { BottleAvailability } from '#lib/shared/bottle-availability.js';
import { findBarcodeMatches } from '#lib/shared/barcode.js';
import type { BottleSortColumn, SortDirection } from '#lib/shared/schemas/bottle-list.js';
import { isoDate } from '#lib/utils/format.js';

/** The fields of a bottle that a client sets. */
export type BottleFields = Omit<NewWineBottle, 'id' | 'createdAt' | 'updatedAt'>;

export function insertBottle(fields: BottleFields, tx: Tx): WineBottle {
    return namingMissingReferences(wineBottles, fields, tx, () =>
        tx.insert(wineBottles).values(fields).returning().get()
    );
}

/** The bottles of `ids` that exist, in no particular order. */
export function findBottles(ids: string[], tx: Tx): WineBottle[] {
    return tx.select().from(wineBottles).where(inArray(wineBottles.id, ids)).all();
}

/** Sets the fields given, and only those; undefined when there is no such bottle. */
export function updateBottle(
    id: string,
    fields: Partial<BottleFields>,
    tx: Tx
): WineBottle | undefined {
    return namingMissingReferences(wineBottles, fields, tx, () =>
        tx
            .update(wineBottles)
            .set({ ...fields, updatedAt: new Date() })
            .where(eq(wineBottles.id, id))
            .returning()
            .get()
    );
}

/** Returns whether there was such a bottle. */
export function deleteBottle(id: string): boolean {
    return db.delete(wineBottles).where(eq(wineBottles.id, id)).run().changes > 0;
}

export function deleteBottles(ids: string[], tx: Tx): void {
    tx.delete(wineBottles).where(inArray(wineBottles.id, ids)).run();
}

/** The name of a format that a bottle just written uses: its foreign key makes it exist. */
export function formatName(formatId: string, tx: Tx): string {
    const format = tx
        .select({ name: wineFormats.name })
        .from(wineFormats)
        .where(eq(wineFormats.id, formatId))
        .get();
    return format!.name;
}

/** The bottles with their format, case and origin, to be narrowed with where(). */
function bottlesWithDetails() {
    return db
        .select()
        .from(wineBottles)
        .leftJoin(origins, eq(wineBottles.originId, origins.id))
        .innerJoin(wineFormats, eq(wineBottles.formatId, wineFormats.id))
        .leftJoin(storageCases, eq(wineBottles.storageCaseId, storageCases.id))
        .leftJoin(storageContainers, eq(storageCases.containerId, storageContainers.id))
        .$dynamic();
}

/** The same, with their wine and the names of its producer, type, color and classification. */
function bottlesWithDefinitions() {
    return bottlesWithDetails()
        .innerJoin(wineDefinitions, eq(wineBottles.definitionId, wineDefinitions.id))
        .innerJoin(wineTypes, eq(wineDefinitions.typeId, wineTypes.id))
        .innerJoin(wineColors, eq(wineDefinitions.colorId, wineColors.id))
        .leftJoin(wineClassifications, eq(wineDefinitions.classificationId, wineClassifications.id))
        .leftJoin(producers, eq(wineDefinitions.producerId, producers.id));
}

type BottleRow = ReturnType<ReturnType<typeof bottlesWithDetails>['all']>[number];
type BottleWithDefinitionRow = ReturnType<ReturnType<typeof bottlesWithDefinitions>['all']>[number];

/** The bottle with its format, case and origin. */
function toBottle(row: BottleRow) {
    return {
        ...row.wine_bottles,
        format: row.wine_formats.name,
        storageCase: row.storage_cases
            ? { ...row.storage_cases, container: row.storage_containers || null }
            : null,
        origin: row.origins
    };
}

function toBottleWithDefinition(row: BottleWithDefinitionRow) {
    return {
        ...toBottle(row),
        definition: {
            ...row.wine_definitions,
            producer: row.producers?.name ?? null,
            type: row.wine_types.type,
            color: row.wine_colors.color,
            colorHex: row.wine_colors.hex,
            classification: row.wine_classifications?.name ?? null
        }
    };
}

/**
 * Every bottle with its format, case and origin but not its wine, for a list that puts each
 * bottle under its wine.
 */
export function listBottlesWithoutDefinitions() {
    return bottlesWithDetails().all().map(toBottle);
}

/** What a list needs to count the bottles still owned of each wine and give their vintages. */
export function ownedBottleStock() {
    return (
        db
            .select({
                definitionId: wineBottles.definitionId,
                availability: wineBottles.availability,
                vintage: wineBottles.vintage
            })
            .from(wineBottles)
            // As the lists of bottles: a database edited by hand may hold a bottle without its format.
            .innerJoin(wineFormats, eq(wineBottles.formatId, wineFormats.id))
            .where(ne(wineBottles.availability, BottleAvailability.CONSUMED))
            .all()
    );
}

/** The fields used to filter, sort and scan the wine list and rank its preview. */
export function wineListBottles() {
    return db
        .select({
            id: wineBottles.id,
            definitionId: wineBottles.definitionId,
            barcode: wineBottles.barcode,
            storageCaseId: wineBottles.storageCaseId,
            vintage: wineBottles.vintage,
            availability: wineBottles.availability,
            originId: wineBottles.originId,
            purchasePrice: wineBottles.purchasePrice,
            currentValue: wineBottles.currentValue,
            drinkFrom: wineBottles.drinkFrom,
            drinkBefore: wineBottles.drinkBefore,
            optimum: wineBottles.optimum
        })
        .from(wineBottles)
        .where(ne(wineBottles.availability, BottleAvailability.CONSUMED))
        .all();
}

/** The location shown for a barcode match, shared by every bottle in the same case. */
export function barcodeLocations() {
    const rows = db
        .select({
            id: storageCases.id,
            name: storageCases.name,
            container: { name: storageContainers.name }
        })
        .from(storageCases)
        .innerJoin(storageContainers, eq(storageCases.containerId, storageContainers.id))
        .all();
    return new Map(rows.map((row) => [row.id, row]));
}

/** Every bottle with its wine, format, case and origin; only those of one wine when given. */
export function listBottlesWithDefinitions(definitionId?: string) {
    return bottlesWithDefinitions()
        .where(definitionId === undefined ? undefined : eq(wineBottles.definitionId, definitionId))
        .all()
        .map(toBottleWithDefinition);
}

/** The bottles with one of these ids or exact barcodes, consumed ones too, found by the indexes. */
export function findBottlesWithDefinitions(ids: string[], barcodes: string[]) {
    return bottlesWithDefinitions()
        .where(or(inArray(wineBottles.id, ids), inArray(wineBottles.barcode, barcodes)))
        .all()
        .map(toBottleWithDefinition);
}

const heldInCase = (caseId: string) =>
    and(
        eq(wineBottles.storageCaseId, caseId),
        eq(wineBottles.availability, BottleAvailability.AVAILABLE)
    );

/**
 * The bottles that a case holds, with their wine, format, case and origin: the available ones, as
 * caseLoads counts them; a bottle out of the cellar keeps its case without being in it.
 */
export function listBottlesInCase(caseId: string) {
    return bottlesWithDefinitions().where(heldInCase(caseId)).all().map(toBottleWithDefinition);
}

/**
 * What a count of the case shows of the labelled bottles that it does not hold, drunk ones
 * included: listBottlesInCase gives those it holds.
 */
export function listLabelsOutsideCase(caseId: string) {
    return db
        .select({
            id: wineBottles.id,
            barcode: sql<string>`${wineBottles.barcode}`,
            vintage: wineBottles.vintage,
            availability: wineBottles.availability,
            storageCaseId: wineBottles.storageCaseId,
            caseName: storageCases.name,
            format: wineFormats.name,
            definitionId: wineBottles.definitionId,
            wine: wineDefinitions.name,
            producer: producers.name,
            color: wineColors.color
        })
        .from(wineBottles)
        .innerJoin(wineFormats, eq(wineBottles.formatId, wineFormats.id))
        .innerJoin(wineDefinitions, eq(wineBottles.definitionId, wineDefinitions.id))
        .innerJoin(wineColors, eq(wineDefinitions.colorId, wineColors.id))
        .leftJoin(producers, eq(wineDefinitions.producerId, producers.id))
        .leftJoin(storageCases, eq(wineBottles.storageCaseId, storageCases.id))
        .where(
            and(
                isNotNull(wineBottles.barcode),
                or(
                    isNull(wineBottles.storageCaseId),
                    ne(wineBottles.storageCaseId, caseId),
                    ne(wineBottles.availability, BottleAvailability.AVAILABLE)
                )
            )
        )
        .all();
}

/**
 * Available bottles with at least one drinking date or optimum year, with their wine, format,
 * case and origin, by id.
 */
export function listAvailableBottlesWithDrinkingDates() {
    return bottlesWithDefinitions()
        .where(
            and(
                eq(wineBottles.availability, BottleAvailability.AVAILABLE),
                or(
                    isNotNull(wineBottles.drinkFrom),
                    isNotNull(wineBottles.drinkBefore),
                    isNotNull(wineBottles.optimum)
                )
            )
        )
        .orderBy(asc(wineBottles.id))
        .all()
        .map(toBottleWithDefinition);
}

/**
 * Load only the requested bottles in the order of the page or barcode matches. A short suffix
 * can match more codes than SQLite allows bound parameters, so pass the ids as one JSON array.
 */
export function bottlesInOrder(rows: { id: string }[]) {
    if (!rows.length) return [];
    const ids = JSON.stringify(rows.map(({ id }) => id));
    return bottlesWithDefinitions()
        .innerJoin(sql`json_each(${ids}) as requested`, sql`requested.value = ${wineBottles.id}`)
        .orderBy(sql`requested.key`)
        .all()
        .map(toBottleWithDefinition);
}

export function bottlesMatchingBarcode(code: string) {
    // The unique index answers a scan without reading the other codes.
    const exact = bottlesWithDefinitions().where(eq(wineBottles.barcode, code)).get();
    if (exact) return [toBottleWithDefinition(exact)];

    const codes = db
        .select({ id: wineBottles.id, barcode: sql<string>`${wineBottles.barcode}` })
        .from(wineBottles)
        .where(isNotNull(wineBottles.barcode))
        .orderBy(sql`rowid`)
        .all();
    return bottlesInOrder(findBarcodeMatches(codes, code));
}

export interface BottleFilters {
    caseId?: string;
    availability?: BottleAvailability;
    consumedFrom?: Date | null;
    consumedTo?: Date | null;
    purchasedFrom?: Date | null;
    purchasedTo?: Date | null;
    optimumFrom?: number;
    optimumTo?: number;
}

/** Only the fields needed to sort matching bottles before loading a page. Dates are UTC days. */
export function bottleSearchKeys(filters: BottleFilters) {
    const consumed = sql<string | null>`date(${wineBottles.consumedDate}, 'unixepoch')`;
    const purchased = sql<string | null>`date(${wineBottles.purchaseDate}, 'unixepoch')`;
    const {
        caseId,
        availability,
        consumedFrom,
        consumedTo,
        purchasedFrom,
        purchasedTo,
        optimumFrom,
        optimumTo
    } = filters;
    return db
        .select({
            id: wineBottles.id,
            name: wineDefinitions.name,
            consumedDate: consumed,
            purchaseDate: purchased
        })
        .from(wineBottles)
        .innerJoin(wineDefinitions, eq(wineBottles.definitionId, wineDefinitions.id))
        .where(
            and(
                caseId ? heldInCase(caseId) : undefined,
                availability ? eq(wineBottles.availability, availability) : undefined,
                consumedFrom ? gte(consumed, isoDate(consumedFrom)) : undefined,
                consumedTo ? lte(consumed, isoDate(consumedTo)) : undefined,
                purchasedFrom ? gte(purchased, isoDate(purchasedFrom)) : undefined,
                purchasedTo ? lte(purchased, isoDate(purchasedTo)) : undefined,
                optimumFrom === undefined ? undefined : gte(wineBottles.optimum, optimumFrom),
                optimumTo === undefined ? undefined : lte(wineBottles.optimum, optimumTo)
            )
        )
        .all();
}

type ValueSort = 'purchaseDate' | 'consumedDate' | 'purchasePrice';

/** Query behind bottlePageIds, exposed for query-plan verification in tests. */
export function bottlePageQuery(
    availabilities: BottleAvailability[],
    sort: ValueSort,
    direction: SortDirection,
    limit: number,
    offset: number
) {
    const column = wineBottles[sort];
    const order = direction === 'asc' ? asc : desc;
    // No filter when every availability is asked: the CHECK constraint allows no other, and the
    // filter would make SQLite fetch the rows one by one through the availability index, slower
    // than reading the table. A filter that leaves some out stays: the index pays off when few
    // bottles pass.
    const everyBottle = Object.values(BottleAvailability).every((value) =>
        availabilities.includes(value)
    );
    return db
        .select({ id: wineBottles.id })
        .from(wineBottles)
        .where(everyBottle ? undefined : inArray(wineBottles.availability, availabilities))
        .orderBy(isNull(column), order(column), asc(wineBottles.id))
        .limit(limit)
        .offset(offset);
}

export function bottlePageIds(...page: Parameters<typeof bottlePageQuery>) {
    return bottlePageQuery(...page).all();
}

/** The id breaks ties in the stable text sort, just as in the SQL sort of dates and prices. */
export function bottleTextKeys(
    availabilities: BottleAvailability[],
    sort: Exclude<BottleSortColumn, ValueSort>
) {
    const columns = {
        definition: wineDefinitions.name,
        location: storageCases.name,
        origin: origins.name,
        format: wineFormats.name,
        barcode: wineBottles.barcode,
        availability: wineBottles.availability
    };
    const query = db
        .select({ id: wineBottles.id, value: columns[sort] })
        .from(wineBottles)
        .where(inArray(wineBottles.availability, availabilities))
        .orderBy(asc(wineBottles.id))
        .$dynamic();
    switch (sort) {
        case 'definition':
            return query
                .innerJoin(wineDefinitions, eq(wineBottles.definitionId, wineDefinitions.id))
                .all();
        case 'location':
            return query
                .leftJoin(storageCases, eq(wineBottles.storageCaseId, storageCases.id))
                .all();
        case 'origin':
            return query.leftJoin(origins, eq(wineBottles.originId, origins.id)).all();
        case 'format':
            return query.innerJoin(wineFormats, eq(wineBottles.formatId, wineFormats.id)).all();
        default:
            return query.all();
    }
}

/**
 * The case and the dates of each bottle in the cellar that a case holds and that has a window end
 * or an optimum year: what the storage page marks, a window start alone never being marked.
 */
export function listCaseDrinkingDates() {
    return db
        .select({
            // Never null: the where leaves those out.
            storageCaseId: sql<string>`${wineBottles.storageCaseId}`,
            drinkFrom: wineBottles.drinkFrom,
            drinkBefore: wineBottles.drinkBefore,
            optimum: wineBottles.optimum
        })
        .from(wineBottles)
        .where(
            and(
                eq(wineBottles.availability, BottleAvailability.AVAILABLE),
                isNotNull(wineBottles.storageCaseId),
                or(isNotNull(wineBottles.drinkBefore), isNotNull(wineBottles.optimum))
            )
        )
        .all();
}

/** How many bottles have one of these availabilities. */
export function countBottlesByAvailability(...availabilities: BottleAvailability[]): number {
    return db
        .select({ count: count() })
        .from(wineBottles)
        .where(inArray(wineBottles.availability, availabilities))
        .get()!.count;
}

/** The bottles available or out of the cellar, with what the bottle lists show of them. */
export function listBottlesNotConsumed() {
    const rows = db
        .select()
        .from(wineBottles)
        .innerJoin(wineDefinitions, eq(wineBottles.definitionId, wineDefinitions.id))
        .innerJoin(wineColors, eq(wineDefinitions.colorId, wineColors.id))
        .leftJoin(storageCases, eq(wineBottles.storageCaseId, storageCases.id))
        .innerJoin(wineFormats, eq(wineBottles.formatId, wineFormats.id))
        .innerJoin(appellations, eq(wineDefinitions.appellationId, appellations.id))
        .leftJoin(origins, eq(wineBottles.originId, origins.id))
        .leftJoin(producers, eq(wineDefinitions.producerId, producers.id))
        .where(
            or(
                eq(wineBottles.availability, BottleAvailability.AVAILABLE),
                eq(wineBottles.availability, BottleAvailability.OUT_OF_CELLAR)
            )
        )
        .all();

    return rows.map(
        ({
            wine_bottles: bottle,
            wine_formats,
            origins,
            wine_definitions,
            wine_colors,
            appellations,
            storage_cases,
            producers
        }) => ({
            id: bottle.id,
            vintage: bottle.vintage,
            optimum: bottle.optimum,
            drinkFrom: bottle.drinkFrom,
            drinkBefore: bottle.drinkBefore,
            formatId: bottle.formatId,
            format: wine_formats.name,
            purchasePrice: bottle.purchasePrice,
            purchaseDate: bottle.purchaseDate,
            currentValue: bottle.currentValue,
            currentValueDate: bottle.currentValueDate,
            originId: bottle.originId,
            origin: origins ? { id: origins.id, name: origins.name } : null,
            barcode: bottle.barcode,
            notes: bottle.notes,
            availability: bottle.availability,
            // Named as the other bottle lists name the wine, which BottleTable reads.
            definition: {
                id: wine_definitions.id,
                name: wine_definitions.name,
                producer: producers?.name ?? null,
                appellation: appellations.name,
                color: wine_colors.color,
                colorHex: wine_colors.hex
            },
            storageCase: storage_cases ? { id: storage_cases.id, name: storage_cases.name } : null
        })
    );
}

/**
 * The columns of a bottle that the API of the admin and the CSV export both give, in the order of
 * the CSV files, with the names of its origin and format, whose tables the query joins.
 */
export const bottleColumns = {
    vintage: wineBottles.vintage,
    optimum: wineBottles.optimum,
    drinkFrom: wineBottles.drinkFrom,
    drinkBefore: wineBottles.drinkBefore,
    originId: wineBottles.originId,
    originName: origins.name,
    formatId: wineBottles.formatId,
    formatName: wineFormats.name,
    barcode: wineBottles.barcode,
    purchasePrice: wineBottles.purchasePrice,
    purchaseDate: wineBottles.purchaseDate,
    currentValue: wineBottles.currentValue,
    currentValueDate: wineBottles.currentValueDate,
    storageCaseId: wineBottles.storageCaseId
};

/** Every bottle with the names of its wine, place and references, for the API of the admin. */
export function listBottlesForAdmin() {
    return db
        .select({
            id: wineBottles.id,
            definitionId: wineBottles.definitionId,
            wineName: wineDefinitions.name,
            producer: producers.name,
            appellationName: appellations.name,
            regionName: regions.name,
            countryName: countries.name,
            typeName: wineTypes.type,
            colorName: wineColors.color,
            ...bottleColumns,
            storageCaseName: storageCases.name,
            notes: wineBottles.notes,
            availability: wineBottles.availability,
            consumedDate: wineBottles.consumedDate,
            createdAt: wineBottles.createdAt,
            updatedAt: wineBottles.updatedAt
        })
        .from(wineBottles)
        .innerJoin(wineDefinitions, eq(wineBottles.definitionId, wineDefinitions.id))
        .innerJoin(appellations, eq(wineDefinitions.appellationId, appellations.id))
        .innerJoin(regions, eq(appellations.regionId, regions.id))
        .innerJoin(countries, eq(regions.countryId, countries.id))
        .innerJoin(wineTypes, eq(wineDefinitions.typeId, wineTypes.id))
        .innerJoin(wineColors, eq(wineDefinitions.colorId, wineColors.id))
        .innerJoin(wineFormats, eq(wineBottles.formatId, wineFormats.id))
        .leftJoin(origins, eq(wineBottles.originId, origins.id))
        .leftJoin(storageCases, eq(wineBottles.storageCaseId, storageCases.id))
        .leftJoin(producers, eq(wineDefinitions.producerId, producers.id))
        .orderBy(desc(wineBottles.createdAt))
        .all();
}

export interface AdminBottleFilters {
    formatId?: string;
    vintage?: number;
    availability?: BottleAvailability;
}

const adminBottleConditions = ({ formatId, vintage, availability }: AdminBottleFilters) =>
    and(
        formatId === undefined ? undefined : eq(wineBottles.formatId, formatId),
        vintage === undefined ? undefined : eq(wineBottles.vintage, vintage),
        availability === undefined ? undefined : eq(wineBottles.availability, availability)
    );

export function countAdminBottles(filters: AdminBottleFilters = {}): number {
    return db
        .select({ count: count() })
        .from(wineBottles)
        .where(adminBottleConditions(filters))
        .get()!.count;
}

/**
 * The bottles of the admin table, newest first, with only what its search reads of them. Bottles
 * added together have the same creation time: the rowid keeps them in the order they were added,
 * so that each one is on one page only.
 */
export function adminBottleKeys(filters: AdminBottleFilters) {
    return db
        .select({
            id: wineBottles.id,
            definitionId: wineBottles.definitionId,
            vintage: wineBottles.vintage,
            barcode: wineBottles.barcode
        })
        .from(wineBottles)
        .where(adminBottleConditions(filters))
        .orderBy(desc(wineBottles.createdAt), sql`rowid`)
        .$dynamic();
}

/** The names of each wine that the search of the admin table reads. */
export function adminBottleWineNames() {
    return db
        .select({
            id: wineDefinitions.id,
            name: wineDefinitions.name,
            producer: producers.name,
            appellation: appellations.name,
            region: regions.name,
            country: countries.name
        })
        .from(wineDefinitions)
        .innerJoin(appellations, eq(wineDefinitions.appellationId, appellations.id))
        .innerJoin(regions, eq(appellations.regionId, regions.id))
        .innerJoin(countries, eq(regions.countryId, countries.id))
        .leftJoin(producers, eq(wineDefinitions.producerId, producers.id))
        .all();
}

/** What the admin table shows of these bottles, in the order given. */
export function adminBottleRows(bottles: { id: string }[]) {
    const ids = JSON.stringify(bottles.map(({ id }) => id));
    return db
        .select({
            id: wineBottles.id,
            wineName: wineDefinitions.name,
            producer: producers.name,
            vintage: wineBottles.vintage,
            appellationName: appellations.name,
            regionName: regions.name,
            countryName: countries.name,
            barcode: wineBottles.barcode,
            formatName: wineFormats.name,
            availability: wineBottles.availability,
            originName: origins.name,
            storageCaseName: storageCases.name
        })
        .from(wineBottles)
        .innerJoin(sql`json_each(${ids}) as requested`, sql`requested.value = ${wineBottles.id}`)
        .innerJoin(wineDefinitions, eq(wineBottles.definitionId, wineDefinitions.id))
        .innerJoin(appellations, eq(wineDefinitions.appellationId, appellations.id))
        .innerJoin(regions, eq(appellations.regionId, regions.id))
        .innerJoin(countries, eq(regions.countryId, countries.id))
        .innerJoin(wineFormats, eq(wineBottles.formatId, wineFormats.id))
        .leftJoin(origins, eq(wineBottles.originId, origins.id))
        .leftJoin(storageCases, eq(wineBottles.storageCaseId, storageCases.id))
        .leftJoin(producers, eq(wineDefinitions.producerId, producers.id))
        .orderBy(sql`requested.key`)
        .all();
}

/** The vintages of the bottles, the latest first. */
export function bottleVintages(): number[] {
    return db
        .selectDistinct({ vintage: sql<number>`${wineBottles.vintage}` })
        .from(wineBottles)
        .where(isNotNull(wineBottles.vintage))
        .orderBy(desc(wineBottles.vintage))
        .all()
        .map(({ vintage }) => vintage);
}

/** The figures of the statistics page, each over the available bottles unless it says otherwise. */
export async function cellarStatistics() {
    // A zero price counts. Only a missing current value falls back to the purchase price.
    const { currentValue, purchasePrice } = wineBottles;
    const valueStats = await db
        .select({
            totalPurchaseValue: sql<number>`COALESCE(SUM(${purchasePrice}), 0)`,
            totalCurrentValue: sql<number>`COALESCE(SUM(${currentValue}), 0)`,
            totalHybridValue: sql<number>`COALESCE(SUM(COALESCE(${currentValue}, ${purchasePrice})), 0)`,
            currentValueCount: count(currentValue),
            purchasePriceOnlyCount: sql<number>`COUNT(${purchasePrice}) FILTER (WHERE ${currentValue} IS NULL)`,
            unpricedCount: sql<number>`COUNT(*) FILTER (WHERE ${currentValue} IS NULL AND ${purchasePrice} IS NULL)`,
            avgPurchasePrice: sql<number | null>`AVG(${purchasePrice})`,
            avgCurrentValue: sql<number | null>`AVG(${currentValue})`
        })
        .from(wineBottles)
        .where(eq(wineBottles.availability, BottleAvailability.AVAILABLE));

    // Total bottles by availability
    const bottlesByAvailability = await db
        .select({
            availability: wineBottles.availability,
            count: count()
        })
        .from(wineBottles)
        .groupBy(wineBottles.availability);

    // The joins below are strictly many-to-one (every foreign key points to a primary key), so
    // each available bottle appears once and COUNT(*) matches COUNT(DISTINCT wine_bottles.id).

    // Wine distribution by type
    const winesByType = await db
        .select({
            type: wineTypes.type,
            count: count()
        })
        .from(wineBottles)
        .innerJoin(wineDefinitions, eq(wineBottles.definitionId, wineDefinitions.id))
        .innerJoin(wineTypes, eq(wineDefinitions.typeId, wineTypes.id))
        .where(eq(wineBottles.availability, BottleAvailability.AVAILABLE))
        .groupBy(wineTypes.type);

    // Wine distribution by color
    const winesByColor = await db
        .select({
            color: wineColors.color,
            hex: wineColors.hex,
            count: count()
        })
        .from(wineBottles)
        .innerJoin(wineDefinitions, eq(wineBottles.definitionId, wineDefinitions.id))
        .innerJoin(wineColors, eq(wineDefinitions.colorId, wineColors.id))
        .where(eq(wineBottles.availability, BottleAvailability.AVAILABLE))
        .groupBy(wineColors.id)
        .orderBy(wineColors.color);

    // Wine distribution by country (top 10)
    const winesByCountry = await db
        .select({
            country: countries.name,
            count: count()
        })
        .from(wineBottles)
        .innerJoin(wineDefinitions, eq(wineBottles.definitionId, wineDefinitions.id))
        .innerJoin(appellations, eq(wineDefinitions.appellationId, appellations.id))
        .innerJoin(regions, eq(appellations.regionId, regions.id))
        .innerJoin(countries, eq(regions.countryId, countries.id))
        .where(eq(wineBottles.availability, BottleAvailability.AVAILABLE))
        .groupBy(countries.id)
        .orderBy(desc(count()))
        .limit(10);

    // Wine distribution by region (top 10). Two countries may each have a region of the same
    // name, such as Central Valley: they stay apart, each with its country.
    const winesByRegion = await db
        .select({
            id: regions.id,
            region: regions.name,
            country: countries.name,
            count: count()
        })
        .from(wineBottles)
        .innerJoin(wineDefinitions, eq(wineBottles.definitionId, wineDefinitions.id))
        .innerJoin(appellations, eq(wineDefinitions.appellationId, appellations.id))
        .innerJoin(regions, eq(appellations.regionId, regions.id))
        .innerJoin(countries, eq(regions.countryId, countries.id))
        .where(eq(wineBottles.availability, BottleAvailability.AVAILABLE))
        .groupBy(regions.id)
        .orderBy(desc(count()))
        .limit(10);

    // Vintage distribution; never null, which the where leaves out
    const winesByVintage = await db
        .select({
            vintage: sql<number>`${wineBottles.vintage}`,
            count: count()
        })
        .from(wineBottles)
        .where(
            and(
                eq(wineBottles.availability, BottleAvailability.AVAILABLE),
                isNotNull(wineBottles.vintage)
            )
        )
        .groupBy(wineBottles.vintage)
        .orderBy(wineBottles.vintage);

    // Age distribution (bottles by decade), derived from winesByVintage without re-scanning.
    const decadeCounts = new Map<number, number>();
    for (const { vintage, count: vintageCount } of winesByVintage) {
        const decade = Math.trunc(vintage / 10) * 10;
        decadeCounts.set(decade, (decadeCounts.get(decade) ?? 0) + vintageCount);
    }
    const winesByDecade = [...decadeCounts.entries()]
        .sort(([a], [b]) => a - b)
        .map(([decade, count]) => ({ decade, count }));

    // Top producers by bottle count. The wines without a producer are left out by the join before
    // the top 10 is taken, so that they do not hold one of its places.
    const topProducers = await db
        .select({
            producerId: producers.id,
            producer: producers.name,
            count: count()
        })
        .from(wineBottles)
        .innerJoin(wineDefinitions, eq(wineBottles.definitionId, wineDefinitions.id))
        .innerJoin(producers, eq(wineDefinitions.producerId, producers.id))
        .where(eq(wineBottles.availability, BottleAvailability.AVAILABLE))
        .groupBy(producers.id)
        .orderBy(desc(count()))
        .limit(10);

    // Total counts: reuse bottlesByAvailability instead of re-scanning wine_bottles.
    const { totalDefinitions } = db
        .select({ totalDefinitions: count() })
        .from(wineDefinitions)
        .get()!;
    const countByAvailability = new Map(
        bottlesByAvailability.map(({ availability, count: availabilityCount }) => [
            availability,
            availabilityCount
        ])
    );
    const totalStats = [
        {
            totalDefinitions,
            totalBottles: countByAvailability.get(BottleAvailability.AVAILABLE) ?? 0,
            totalConsumed: countByAvailability.get(BottleAvailability.CONSUMED) ?? 0,
            totalOutOfCellar: countByAvailability.get(BottleAvailability.OUT_OF_CELLAR) ?? 0
        }
    ];

    return {
        valueStats,
        bottlesByAvailability,
        winesByType,
        winesByColor,
        winesByCountry,
        winesByRegion,
        winesByVintage,
        winesByDecade,
        topProducers,
        totalStats
    };
}

const availableCount = sql<number>`COUNT(CASE WHEN ${wineBottles.availability} = 'available' THEN 1 END)`;
// Literal 0 (not a bound parameter) so SQLite matches wine_definitions_target_quantity_idx
// (WHERE target_quantity > 0) at prepare time without needing STAT4 re-planning.
const hasTarget = sql`${wineDefinitions.targetQuantity} > 0`;
const belowTarget = sql`${availableCount} < ${wineDefinitions.targetQuantity}`;

/** Query behind countWineShortages, exposed for query-plan verification in tests. */
export function countWineShortagesQuery(database: Tx = db) {
    const availableBottles = sql<number>`(SELECT count(*) FROM ${wineBottles}
        WHERE ${wineBottles.availability} = ${BottleAvailability.AVAILABLE}
            AND ${wineBottles.definitionId} = ${wineDefinitions.id})`;
    return database
        .select({ count: count() })
        .from(wineDefinitions)
        .where(and(hasTarget, sql`${availableBottles} < ${wineDefinitions.targetQuantity}`));
}

/** The navigation only needs the count, without prices or wine details. */
export function countWineShortages() {
    return countWineShortagesQuery().get()!.count;
}

/**
 * The wines with fewer available bottles than their target quantity, with their bottle counts and
 * prices. A wine without a target is left out, and one with a target of 0 is never short.
 */
export async function winesBelowTarget() {
    const shortageData = await db
        .select({
            // Wine definition fields
            id: wineDefinitions.id,
            name: wineDefinitions.name,
            producer: producers.name,
            // Never null: the where leaves those out
            targetQuantity: sql<number>`${wineDefinitions.targetQuantity}`,
            imageId: wineDefinitions.imageId,

            // Location data
            appellation: appellations.name,
            region: regions.name,
            country: countries.name,

            // Wine type and color
            type: wineTypes.type,
            color: wineColors.color,
            classification: wineClassifications.name,

            // Current bottle count (available bottles only)
            currentCount: availableCount,

            // Total bottle count (all bottles including consumed/out of cellar)
            totalCount: sql<number>`COALESCE(COUNT(${wineBottles.id}), 0)`,

            // Price statistics (available and out_of_cellar bottles with purchase prices)
            minPrice: sql<
                number | null
            >`MIN(CASE WHEN (${wineBottles.availability} = 'available' OR ${wineBottles.availability} = 'out_of_cellar') AND ${wineBottles.purchasePrice} IS NOT NULL THEN ${wineBottles.purchasePrice} END)`,
            maxPrice: sql<
                number | null
            >`MAX(CASE WHEN (${wineBottles.availability} = 'available' OR ${wineBottles.availability} = 'out_of_cellar') AND ${wineBottles.purchasePrice} IS NOT NULL THEN ${wineBottles.purchasePrice} END)`,
            avgPrice: sql<
                number | null
            >`AVG(CASE WHEN (${wineBottles.availability} = 'available' OR ${wineBottles.availability} = 'out_of_cellar') AND ${wineBottles.purchasePrice} IS NOT NULL THEN ${wineBottles.purchasePrice} END)`
        })
        .from(wineDefinitions)
        .innerJoin(appellations, eq(wineDefinitions.appellationId, appellations.id))
        .innerJoin(regions, eq(appellations.regionId, regions.id))
        .innerJoin(countries, eq(regions.countryId, countries.id))
        .innerJoin(wineTypes, eq(wineDefinitions.typeId, wineTypes.id))
        .innerJoin(wineColors, eq(wineDefinitions.colorId, wineColors.id))
        .leftJoin(wineClassifications, eq(wineDefinitions.classificationId, wineClassifications.id))
        .leftJoin(wineBottles, eq(wineDefinitions.id, wineBottles.definitionId))
        .leftJoin(producers, eq(wineDefinitions.producerId, producers.id))
        .where(hasTarget)
        .groupBy(
            wineDefinitions.id,
            wineDefinitions.name,
            producers.name,
            wineDefinitions.targetQuantity,
            wineDefinitions.imageId,
            appellations.name,
            regions.name,
            countries.name,
            wineTypes.type,
            wineColors.color,
            wineClassifications.name
        )
        .having(belowTarget);

    return shortageData;
}
