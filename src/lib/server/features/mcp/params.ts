import { bottleSchema, bulkBottleChangesSchema } from '#lib/shared/schemas/bottle.js';
import { id, optionalDate, optionalId } from '#lib/shared/schemas/common.js';
import { producerSchema } from '#lib/shared/schemas/producer.js';
import { wineDefinitionSchema } from '#lib/shared/schemas/wine.js';

// The parameters that several tools take, each described for the assistant.

/** The bottles of a write tool, by the ids that the read tools give. */
export const bottleIds = bulkBottleChangesSchema.shape.ids.describe(
    'The ids of the bottles, as get_wine, list_bottles or find_bottle_by_barcode give them.'
);

const wine = wineDefinitionSchema.shape;

/** The fields of a wine that add_wine and update_wine take, but its rating and grapes. */
export const wineFields = {
    name: wine.name.describe('Its name, as on the label, without the vintage: Château Margaux.'),
    producer: wine.producer.describe(
        'Its producer, the estate or the house, by name: the producer that has this name, capitals, accents and blanks aside, or a new one of that name when none has it. list_producers lists them.'
    ),
    producerId: wine.producerId.describe(
        'The id of its producer, from list_producers or create_producer. Given with producer, both must name the same producer, or the call is refused.'
    ),
    appellationId: id.describe('The id of its appellation, from search_appellations.'),
    typeId: id.describe('The id of its type, from list_choices.'),
    colorId: id.describe('The id of its color, from list_choices.'),
    classificationId: optionalId.describe('The id of its classification, from list_choices.'),
    website: wine.website.describe('Its website, an http(s) address.'),
    description: wine.description.describe(
        "Its description: tasting notes, food pairings, the owner's words."
    ),
    targetQuantity: wine.targetQuantity.describe(
        'How many bottles to keep in the cellar: get_wine_shortage lists the wines below it.'
    )
};

const producer = producerSchema.shape;

/** The fields of a producer that create_producer and update_producer take, but its photo. */
export const producerFields = {
    name: producer.name.describe('Its name, the estate or the house: Domaine Leflaive.'),
    countryId: producer.countryId.describe(
        'The id of its country, from list_choices; a regionId gives it already. Given without regionId, it removes the region; null removes the country and the region.'
    ),
    regionId: producer.regionId.describe(
        "The id of its region, from list_choices: its country is the region's. null removes the region, and the country unless countryId is given."
    ),
    website: producer.website.describe('Its website, an http(s) address.'),
    contact: producer.contact.describe('How to reach it, as free text: address, phone, e-mail.'),
    description: producer.description.describe(
        "Its description: its history, its style, the owner's words."
    )
};

/** Where bottles were bought: only an origin of list_choices, which no tool adds. */
export const originParam = optionalId.describe(
    'The id of where they were bought, from list_choices. An origin missing from list_choices is left out: the owner adds it in the app, then gives it with update_bottles.'
);

/** A day, of a write or that bounds a search. */
export const dateParam = (what: string) => optionalDate.describe(`YYYY-MM-DD: ${what}.`);

/** The start of the drinking window, « à partir de », as add_bottles and update_bottles take it. */
export const drinkFromParam = bottleSchema.shape.drinkFrom.describe(
    'The start of their drinking window: the year, YYYY, or the month of a year, YYYY-MM, from the start of which they can be drunk, 2028 for "not before 2028". A window that would end before it starts is refused. null removes it.'
);

/** The end of the drinking window, « avant fin », as add_bottles and update_bottles take it. */
export const drinkBeforeParam = bottleSchema.shape.drinkBefore.describe(
    'The end of their drinking window: the year, YYYY, or the month of a year, YYYY-MM, by the end of which to drink them. For "this month" or "this year", the current month or year with drinkFrom null, as the app does: a window that would end before it starts is refused. null removes it.'
);
