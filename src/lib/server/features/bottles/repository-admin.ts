import { and, count, desc, eq, isNotNull, sql } from 'drizzle-orm';
import { db } from '#lib/server/db/index.js';
import {
    appellations,
    countries,
    origins,
    producers,
    regions,
    storageCases,
    wineBottles,
    wineColors,
    wineDefinitions,
    wineFormats,
    wineTypes
} from '#lib/server/db/schema.js';
import type { BottleAvailability } from '#lib/shared/bottle-availability.js';
import { bottleColumns } from './repository';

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
