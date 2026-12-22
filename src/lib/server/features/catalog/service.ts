import { db } from '#lib/server/db/index.js';
import {
    origins,
    wineBottles,
    wineClassifications,
    wineColors,
    wineDefinitions,
    wineFormats,
    wineTypes,
    type WineDefinition
} from '#lib/server/db/schema.js';
import type { Tx } from '#lib/server/db/connection.js';
import { drinkSoon } from '#lib/server/features/bottles/drink-soon.js';
import {
    barcodeLocations,
    ownedBottleStock,
    wineListBottles
} from '#lib/server/features/bottles/repository.js';
import { listBottlesWithoutDefinitions } from '#lib/server/features/bottles/service.js';
import { followMainPhotoChange } from '#lib/server/features/images/service.js';
import { producerIdOf } from '#lib/server/features/producers/service.js';
import { createLookupCrud } from '#lib/server/features/shared/lookup-crud.js';
import { ConflictError, NotFoundError } from '#lib/server/http/errors.js';
import { imageUrl } from '#lib/server/paths.js';
import { namedSchema, wineColorBodySchema } from '#lib/shared/schemas/reference.js';
import { startingHex } from '#lib/shared/wine-colors.js';
import type { WineDefinitionInput } from '#lib/shared/schemas/wine.js';
import {
    countBottlesOf,
    deleteBottlesOf,
    deleteDefinition,
    getDefinition,
    getDefinitionWithLocation,
    insertDefinition,
    listDefinitionsWithLocation,
    producerName,
    updateDefinition,
    wineListDefinitions,
    type StoredDefinition,
    type WineWithLocation
} from './repository';

export { listDefinitionNames, listDefinitionsForAdmin } from './repository';

// The reference lists of the wine and bottle forms.

export const wineTypeHandlers = createLookupCrud({
    table: wineTypes,
    nameColumn: 'type',
    schema: namedSchema,
    usage: { column: wineDefinitions.typeId, usedBy: 'wine_definitions' }
});

export const wineColorHandlers = createLookupCrud({
    table: wineColors,
    nameColumn: 'color',
    schema: wineColorBodySchema,
    defaults: ({ name }) => ({ hex: startingHex(name) }),
    usage: { column: wineDefinitions.colorId, usedBy: 'wine_definitions' }
});

export const wineClassificationHandlers = createLookupCrud({
    table: wineClassifications,
    nameColumn: 'name',
    schema: namedSchema,
    usage: { column: wineDefinitions.classificationId, usedBy: 'wine_definitions' }
});

export const wineFormatHandlers = createLookupCrud({
    table: wineFormats,
    nameColumn: 'name',
    schema: namedSchema,
    usage: { column: wineBottles.formatId, usedBy: 'bottles' }
});

export const originHandlers = createLookupCrud({
    table: origins,
    nameColumn: 'name',
    schema: namedSchema,
    usage: { column: wineBottles.originId, usedBy: 'bottles' }
});

/** The flat location fields of a wine, for the lists that show them. */
const flatLocation = ({ appellation }: WineWithLocation) => ({
    region: appellation.region.name,
    appellationName: appellation.name,
    country: appellation.region.country.name
});

export function listDefinitions() {
    return listDefinitionsWithLocation().map((wine) => ({
        ...wine,
        grapeVarieties: wine.grapeVarieties || [],
        ...flatLocation(wine)
    }));
}

const wineNotFound = () => new NotFoundError('Wine definition not found');

export function getDefinitionDetails(id: string) {
    const wine = getDefinitionWithLocation(id);
    if (!wine) throw wineNotFound();
    return {
        ...wine,
        website: wine.website || null,
        description: wine.description || null,
        imageId: wine.imageId || null,
        grapeVarieties: wine.grapeVarieties || []
    };
}

/**
 * The columns of the fields of a wine: its producer as an id, given by `producerId` or by its
 * name, `producer`, which creates a producer of that name when there is none.
 */
function stored({ producer, ...wine }: Partial<WineDefinitionInput>, tx: Tx) {
    const producerId = producerIdOf({ producerId: wine.producerId, producer }, tx);
    return { ...wine, ...(producerId !== undefined && { producerId }) };
}

/** A wine as a save answers it: with the name of its producer, as before producers were a list. */
const saved = (wine: WineDefinition, tx: Tx) => ({
    ...wine,
    producer: producerName(wine.producerId, tx)
});

export const createDefinition = (data: WineDefinitionInput) =>
    db.transaction((tx) => saved(insertDefinition(stored(data, tx) as StoredDefinition, tx), tx));

/** Changes the fields of `data` on the wine. Throws a NotFoundError for an unknown wine. */
function changeDefinition(id: string, data: Partial<WineDefinitionInput>, tx: Tx) {
    const wine = updateDefinition(id, stored(data, tx), tx);
    if (!wine) throw wineNotFound();
    return wine;
}

/** Replaces every field of the wine; its photos follow a change of its main one. */
export const replaceDefinition = (id: string, data: WineDefinitionInput) =>
    db.transaction((tx) => {
        const formerMainId = getDefinition(id, tx)?.imageId ?? null;
        changeDefinition(id, data, tx);
        followMainPhotoChange(id, formerMainId, tx);
        return saved(getDefinition(id, tx)!, tx);
    });

/**
 * Changes the fields of `changes` on the wine and leaves the others as they are. Its photos stay:
 * replaceDefinition changes them.
 */
export const editDefinition = (
    id: string,
    changes: Partial<Omit<WineDefinitionInput, 'imageId'>>
) => db.transaction((tx) => saved(changeDefinition(id, changes, tx), tx));

/**
 * Deletes the wine, with its bottles when `withBottles` is set. Without it, throws a ConflictError
 * (in_use) with their count while bottles use it, for the admin page to offer to delete them too.
 * Throws a NotFoundError for an unknown wine.
 */
export function deleteDefinitionAndBottles(id: string, withBottles: boolean): void {
    // In one transaction: the bottles counted are those deleted, and a failure deletes none.
    db.transaction((tx) => {
        const bottleCount = countBottlesOf(id, tx);
        if (bottleCount > 0 && !withBottles) {
            throw new ConflictError(
                'in_use',
                `This wine has ${bottleCount} bottle${bottleCount > 1 ? 's' : ''} in the cellar`,
                { bottleCount }
            );
        }
        if (withBottles) deleteBottlesOf(id, tx);
        if (!deleteDefinition(id, tx)) throw wineNotFound();
    });
}

/** Every wine, in `definition`, with its bottles in `bottles`, which do not repeat the wine. */
export function listWines() {
    return wineGroups(wholeWines(), listBottlesWithoutDefinitions());
}

/**
 * Every wine as listWines gives it, with only its bottles still owned, each with its availability
 * and vintage alone.
 */
export function listWineStock() {
    return wineGroups(wholeWines(), ownedBottleStock());
}

const wholeWines = () =>
    listDefinitionsWithLocation().map((wine) => ({
        ...wine,
        ...flatLocation(wine),
        classification: wine.classification || undefined,
        website: wine.website || undefined,
        description: wine.description || undefined
    }));

function wineGroups<W extends { id: string }, B extends { definitionId: string }>(
    wines: W[],
    bottles: B[]
) {
    const bottlesByWine = Map.groupBy(bottles, (bottle) => bottle.definitionId);
    return wines.map((definition) => ({
        definition,
        bottles: bottlesByWine.get(definition.id) ?? []
    }));
}

/**
 * The wines of /wines with their bottles still owned. The browser searches, filters and sorts the
 * whole cellar, so every field here is sent once per wine or per bottle: the dialogs load what
 * only they need. A barcode names one bottle, so the random ids, which hardly compress, stay out.
 * SvelteKit sends the case that several bottles share only once.
 */
export function wineList() {
    const groups = wineGroups(wineListDefinitions(), wineListBottles());
    const locations = barcodeLocations();
    const wines = groups.map(({ definition: { image, ...wine }, bottles }) => ({
        definition: { ...wine, imageUrl: image && imageUrl(image) },
        bottles: bottles.map(
            ({
                vintage,
                availability,
                purchasePrice,
                currentValue,
                originId,
                barcode,
                storageCaseId
            }) => ({
                vintage,
                availability,
                purchasePrice,
                currentValue,
                originId,
                barcode,
                storageCase:
                    barcode && storageCaseId ? (locations.get(storageCaseId) ?? null) : null
            })
        )
    }));
    return { wines, toDrink: drinkSoon(groups) };
}
