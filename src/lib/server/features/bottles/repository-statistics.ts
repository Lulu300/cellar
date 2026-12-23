import { and, count, desc, eq, isNotNull, sql } from 'drizzle-orm';
import type { Tx } from '#lib/server/db/connection.js';
import { db } from '#lib/server/db/index.js';
import {
    appellations,
    countries,
    producers,
    regions,
    wineBottles,
    wineClassifications,
    wineColors,
    wineDefinitions,
    wineTypes
} from '#lib/server/db/schema.js';
import { BottleAvailability } from '#lib/shared/bottle-availability.js';

/** What the available bottles are worth. A zero price counts. */
function valueOfBottles() {
    // Only a missing current value falls back to the purchase price.
    const { currentValue, purchasePrice } = wineBottles;
    return db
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
}

/** How many bottles have each availability. */
function countByAvailability() {
    return db
        .select({
            availability: wineBottles.availability,
            count: count()
        })
        .from(wineBottles)
        .groupBy(wineBottles.availability);
}

// The joins below are strictly many-to-one (every foreign key points to a primary key), so
// each available bottle appears once and COUNT(*) matches COUNT(DISTINCT wine_bottles.id).

function countByType() {
    return db
        .select({
            type: wineTypes.type,
            count: count()
        })
        .from(wineBottles)
        .innerJoin(wineDefinitions, eq(wineBottles.definitionId, wineDefinitions.id))
        .innerJoin(wineTypes, eq(wineDefinitions.typeId, wineTypes.id))
        .where(eq(wineBottles.availability, BottleAvailability.AVAILABLE))
        .groupBy(wineTypes.type);
}

function countByColor() {
    return db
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
}

/** The 10 countries with the most bottles. */
function countByCountry() {
    return db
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
}

/**
 * The 10 regions with the most bottles. Two countries may each have a region of the same name,
 * such as Central Valley: they stay apart, each with its country.
 */
function countByRegion() {
    return db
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
}

/** The vintages, the oldest first; never null, which the where leaves out. */
function countByVintage() {
    return db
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
}

/** The bottles of each decade, from those of each vintage, without reading them again. */
function countByDecade(vintages: { vintage: number; count: number }[]) {
    const decades = new Map<number, number>();
    for (const { vintage, count } of vintages) {
        const decade = Math.trunc(vintage / 10) * 10;
        decades.set(decade, (decades.get(decade) ?? 0) + count);
    }
    return [...decades.entries()]
        .sort(([a], [b]) => a - b)
        .map(([decade, count]) => ({ decade, count }));
}

/**
 * The 10 producers with the most bottles. The wines without a producer are left out by the join
 * before the top 10 is taken, so that they do not hold one of its places.
 */
function countByProducer() {
    return db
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
}

/** How many wines there are, and bottles of each availability, as countByAvailability gave them. */
function totals(bottles: { availability: BottleAvailability; count: number }[]) {
    const { totalDefinitions } = db
        .select({ totalDefinitions: count() })
        .from(wineDefinitions)
        .get()!;
    const counts = new Map(bottles.map(({ availability, count }) => [availability, count]));
    return {
        totalDefinitions,
        totalBottles: counts.get(BottleAvailability.AVAILABLE) ?? 0,
        totalConsumed: counts.get(BottleAvailability.CONSUMED) ?? 0,
        totalOutOfCellar: counts.get(BottleAvailability.OUT_OF_CELLAR) ?? 0
    };
}

/** The figures of the statistics page, each over the available bottles unless it says otherwise. */
export async function cellarStatistics() {
    const valueStats = await valueOfBottles();
    const bottlesByAvailability = await countByAvailability();
    const winesByType = await countByType();
    const winesByColor = await countByColor();
    const winesByCountry = await countByCountry();
    const winesByRegion = await countByRegion();
    const winesByVintage = await countByVintage();
    const topProducers = await countByProducer();
    return {
        valueStats,
        bottlesByAvailability,
        winesByType,
        winesByColor,
        winesByCountry,
        winesByRegion,
        winesByVintage,
        winesByDecade: countByDecade(winesByVintage),
        topProducers,
        totalStats: [totals(bottlesByAvailability)]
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
