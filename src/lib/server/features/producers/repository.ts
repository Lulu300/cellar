import { and, eq, inArray, isNotNull, sql } from 'drizzle-orm';
import type { Tx } from '#lib/server/db/connection.js';
import {
    appellations,
    countries,
    producers,
    regions,
    wineBottles,
    wineClassifications,
    wineColors,
    wineDefinitions,
    wineTypes,
    type Producer
} from '#lib/server/db/schema.js';
import { BottleAvailability } from '#lib/shared/bottle-availability.js';

const COUNTED_AVAILABILITIES = [BottleAvailability.AVAILABLE, BottleAvailability.CONSUMED];

/**
 * The producers with the names of their country and region, and what they count: their wines,
 * their bottles in the cellar and those drunk.
 */
export const producerRows = (tx: Tx) => {
    const wineCounts = tx
        .select({
            producerId: wineDefinitions.producerId,
            wineCount: sql<number>`count(*)`.as('wine_count')
        })
        .from(wineDefinitions)
        .where(isNotNull(wineDefinitions.producerId))
        .groupBy(wineDefinitions.producerId)
        .as('producer_wine_counts');

    const bottleCounts = tx
        .select({
            producerId: wineDefinitions.producerId,
            bottleCount:
                sql<number>`count(*) FILTER (WHERE ${wineBottles.availability} = ${BottleAvailability.AVAILABLE})`.as(
                    'bottle_count'
                ),
            consumedCount:
                sql<number>`count(*) FILTER (WHERE ${wineBottles.availability} = ${BottleAvailability.CONSUMED})`.as(
                    'consumed_count'
                )
        })
        .from(wineBottles)
        .innerJoin(wineDefinitions, eq(wineBottles.definitionId, wineDefinitions.id))
        .where(
            and(
                isNotNull(wineDefinitions.producerId),
                inArray(wineBottles.availability, COUNTED_AVAILABILITIES)
            )
        )
        .groupBy(wineDefinitions.producerId)
        .as('producer_bottle_counts');

    return tx
        .select({
            id: producers.id,
            name: producers.name,
            countryId: producers.countryId,
            countryName: countries.name,
            regionId: producers.regionId,
            regionName: regions.name,
            website: producers.website,
            contact: producers.contact,
            description: producers.description,
            imageId: producers.imageId,
            wineCount: sql<number>`coalesce(${wineCounts.wineCount}, 0)`,
            bottleCount: sql<number>`coalesce(${bottleCounts.bottleCount}, 0)`,
            consumedCount: sql<number>`coalesce(${bottleCounts.consumedCount}, 0)`,
            createdAt: producers.createdAt,
            updatedAt: producers.updatedAt
        })
        .from(producers)
        .leftJoin(countries, eq(producers.countryId, countries.id))
        .leftJoin(regions, eq(producers.regionId, regions.id))
        .leftJoin(wineCounts, eq(producers.id, wineCounts.producerId))
        .leftJoin(bottleCounts, eq(producers.id, bottleCounts.producerId))
        .$dynamic();
};

export type ProducerRow = ReturnType<ReturnType<typeof producerRows>['all']>[number];

export function getProducer(id: string, tx: Tx): Producer | undefined {
    return tx.select().from(producers).where(eq(producers.id, id)).get();
}

/** Moves the wines of producer `fromId` to producer `toId`. */
export function moveWines(fromId: string, toId: string, tx: Tx): void {
    tx.update(wineDefinitions)
        .set({ producerId: toId, updatedAt: new Date() })
        .where(eq(wineDefinitions.producerId, fromId))
        .run();
}

export function changeProducer(id: string, values: Partial<Producer>, tx: Tx): void {
    tx.update(producers)
        .set({ ...values, updatedAt: new Date() })
        .where(eq(producers.id, id))
        .run();
}

export function deleteProducer(id: string, tx: Tx): void {
    tx.delete(producers).where(eq(producers.id, id)).run();
}

/** The wines of a producer, by name, with where they come from and their bottles counted. */
export function winesOfProducer(producerId: string, tx: Tx) {
    const bottleCounts = tx
        .select({
            definitionId: wineBottles.definitionId,
            bottleCount:
                sql<number>`count(*) FILTER (WHERE ${wineBottles.availability} = ${BottleAvailability.AVAILABLE})`.as(
                    'bottle_count'
                ),
            consumedCount:
                sql<number>`count(*) FILTER (WHERE ${wineBottles.availability} = ${BottleAvailability.CONSUMED})`.as(
                    'consumed_count'
                )
        })
        .from(wineBottles)
        .innerJoin(wineDefinitions, eq(wineBottles.definitionId, wineDefinitions.id))
        .where(
            and(
                eq(wineDefinitions.producerId, producerId),
                inArray(wineBottles.availability, COUNTED_AVAILABILITIES)
            )
        )
        .groupBy(wineBottles.definitionId)
        .as('wine_bottle_counts');

    return tx
        .select({
            id: wineDefinitions.id,
            name: wineDefinitions.name,
            imageId: wineDefinitions.imageId,
            type: wineTypes.type,
            color: wineColors.color,
            colorHex: wineColors.hex,
            classification: wineClassifications.name,
            appellationName: appellations.name,
            regionName: regions.name,
            countryName: countries.name,
            bottleCount: sql<number>`coalesce(${bottleCounts.bottleCount}, 0)`,
            consumedCount: sql<number>`coalesce(${bottleCounts.consumedCount}, 0)`
        })
        .from(wineDefinitions)
        .innerJoin(appellations, eq(wineDefinitions.appellationId, appellations.id))
        .innerJoin(regions, eq(appellations.regionId, regions.id))
        .innerJoin(countries, eq(regions.countryId, countries.id))
        .innerJoin(wineTypes, eq(wineDefinitions.typeId, wineTypes.id))
        .innerJoin(wineColors, eq(wineDefinitions.colorId, wineColors.id))
        .leftJoin(wineClassifications, eq(wineDefinitions.classificationId, wineClassifications.id))
        .leftJoin(bottleCounts, eq(wineDefinitions.id, bottleCounts.definitionId))
        .where(eq(wineDefinitions.producerId, producerId))
        .orderBy(wineDefinitions.name)
        .all();
}
