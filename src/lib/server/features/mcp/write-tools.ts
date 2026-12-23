import type { ToolAnnotations } from '@modelcontextprotocol/server';
import { z } from 'zod';
import {
    bottleChangesSchema,
    bottleSchema,
    newBottlesSchema,
    validAllocations
} from '#lib/shared/schemas/bottle.js';
import { id, longText, optionalId } from '#lib/shared/schemas/common.js';
import { rating, wineDefinitionSchema } from '#lib/shared/schemas/wine.js';
import { wishSchema } from '#lib/shared/schemas/wish.js';
import * as output from './outputs';
import {
    bottleIds,
    dateParam,
    drinkBeforeParam,
    drinkFromParam,
    originParam,
    producerFields,
    wineFields
} from './params';
import {
    addBottles,
    addProducer,
    addWine,
    addWish,
    changeBottleNotes,
    deleteBottles,
    editBottles,
    editProducer,
    editWine,
    editWish,
    markDrunk,
    moveBottles,
    putBack,
    rateWine,
    removeWishById,
    takeOut
} from './service';
import { writeTool, type Tool } from './tool';

/** A tool that adds to the cellar, changing nothing there. */
const ADDS: ToolAnnotations = {
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: false,
    openWorldHint: false
};

/** A tool that changes what the cellar holds: `idempotent` when a second call changes nothing more. */
const changes = (idempotent: boolean): ToolAnnotations => ({
    readOnlyHint: false,
    destructiveHint: true,
    idempotentHint: idempotent,
    openWorldHint: false
});

/** What a tool that writes bottles answers, which its description ends with. */
const ANSWERS_BOTTLES =
    'Answers the bottles written (bottles), each with the ids of its wine (wineId), its case (caseId in the cellar, formerCaseId out of it) and its origin (originId).';

// A tool that changes the fields given makes its arguments partial, but the ids of what it changes:
// a field that reads nothing as null, such as a producer, would otherwise clear it when left out.

/** Whether a write tool was given something to change besides the ids of what it changes. */
const changesSomething = (args: object) => Object.keys(args).length > 1;

const wine = wineDefinitionSchema.shape;
const bottle = bottleChangesSchema.shape;

/**
 * The tools that write, which tools/list gives after those that only read, in this order. Each one
 * checks its arguments with the rules of the API. An argument they do not know is refused, as
 * PATCH /api/bottles refuses a field: dropped, a misspelt one would leave the write done without it.
 */
export const WRITE_TOOLS: Tool[] = [
    writeTool(
        'add_wine',
        {
            title: 'Add a wine',
            description:
                'Creates a wine, without bottles: add_bottles adds them. Answers it as get_wine does. Look for it with search_wines first: a wine is added once, then gets bottles of each vintage, and no tool deletes a wine.',
            inputSchema: wineDefinitionSchema
                .omit({ imageId: true })
                .extend({
                    ...wineFields,
                    rating: wine.rating.describe(
                        "The owner's rating, from 1 to 5, half points included."
                    ),
                    grapeVarieties: wine.grapeVarieties.describe(
                        'Its grapes, each by its name: ["Merlot", "Cabernet Sauvignon"].'
                    )
                })
                .strict(),
            outputSchema: output.wineDetails,
            annotations: ADDS
        },
        (wine) => addWine({ ...wine, imageId: null })
    ),

    writeTool(
        'create_producer',
        {
            title: 'Add a producer',
            description:
                'Adds a producer to the list, without wines: add_wine and update_wine give a wine its producer. Answers it as get_producer does, with created true. A producer that has this name already, capitals, accents and blanks aside, is answered instead, unchanged, with created false: update_producer changes its fields. add_wine also creates the producer of a name that none has; no tool deletes or merges producers, the owner does it in the app.',
            inputSchema: z.strictObject(producerFields),
            outputSchema: output.createdProducer,
            annotations: ADDS
        },
        (fields) => addProducer(fields)
    ),

    writeTool(
        'add_bottles',
        {
            title: 'Add bottles',
            description: `Adds bottles of a wine to the cellar (available), optionally split between cases, each with its own id and, when Cellar numbers them, its own barcode: for bottles just bought. All or none: a case without room for them adds none. delete_bottles removes bottles added by mistake. When the wine is on the wishlist (get_wishlist), ask the owner whether to remove it with remove_wish. ${ANSWERS_BOTTLES}`,
            inputSchema: z
                .object({
                    wineId: id.describe('The id of the wine, from search_wines or add_wine.'),
                    quantity: newBottlesSchema.shape.quantity.describe('How many bottles to add.'),
                    formatId: id.describe('The id of their format, from list_choices.'),
                    vintage: bottleSchema.shape.vintage.describe(
                        'Their vintage, a year: 0 or left out for a wine without one.'
                    ),
                    optimum: bottleSchema.shape.optimum.describe(
                        'The year they are at their best.'
                    ),
                    drinkFrom: drinkFromParam,
                    drinkBefore: drinkBeforeParam,
                    originId: originParam,
                    purchasePrice: bottleSchema.shape.purchasePrice.describe(
                        "The price of one bottle, in the cellar's currency."
                    ),
                    purchaseDate: dateParam('the day they were bought'),
                    caseId: optionalId.describe(
                        'The id of their case, from get_free_space. With neither caseId nor allocations, they are in the cellar without a place.'
                    ),
                    allocations: newBottlesSchema.shape.allocations.describe(
                        'Instead of caseId, split the purchase between distinct cases from get_free_space. Their quantities must add up to quantity.'
                    ),
                    barcode: bottleSchema.shape.barcode.describe(
                        'The barcode of their label, for a single bottle: left out, Cellar numbers them when its automatic barcodes are on.'
                    ),
                    notes: bottleSchema.shape.notes.describe('Notes, on each bottle.')
                })
                .strict()
                .refine(
                    (purchase) => validAllocations(purchase, purchase.caseId),
                    'Split the full quantity between distinct cases without caseId'
                ),
            outputSchema: output.writtenBottles,
            annotations: ADDS
        },
        (bottles) => addBottles(bottles)
    ),

    writeTool(
        'add_wish',
        {
            title: 'Add to the wishlist',
            description:
                'Adds a wine to buy to the wishlist: a wine of the cellar by its id, at most once, or the name of a wine not in the cellar yet as text. Answers the wish as get_wishlist does. A wine already on the wishlist is refused, with the id of its wish in the details: update_wish changes it.',
            inputSchema: z
                .strictObject({
                    wineId: optionalId.describe(
                        'The id of a wine of the cellar, from search_wines. Give it or text.'
                    ),
                    text: wishSchema.shape.text.describe(
                        'The name of a wine not in the cellar yet, as the owner would write it. Give it or wineId.'
                    ),
                    quantity: wishSchema.shape.quantity.describe('How many bottles to buy.'),
                    note: wishSchema.shape.note.describe(
                        'A note: where to buy it, for which occasion…'
                    )
                })
                .refine(
                    ({ wineId, text }) => (wineId === null) !== (text === null),
                    'Give wineId or text, not both'
                ),
            outputSchema: output.wish,
            annotations: ADDS
        },
        ({ wineId, ...wish }) => addWish({ ...wish, definitionId: wineId })
    ),

    writeTool(
        'remove_wish',
        {
            title: 'Remove from the wishlist',
            description:
                'Removes a wish from the wishlist, such as a wine just bought: ask the owner first, as the app does. Its quantity and note are lost; update_wish changes them instead.',
            inputSchema: z.strictObject({
                wishId: id.describe('The id of the wish, from get_wishlist.')
            }),
            outputSchema: output.removedWish,
            annotations: changes(true)
        },
        ({ wishId }) => removeWishById(wishId)
    ),

    writeTool(
        'mark_bottles_drunk',
        {
            title: 'Mark bottles drunk',
            description: `Marks bottles as drunk (consumed) on a day, the note after the notes of each one. Each keeps the case it was in as its formerLocation, without taking room there. A bottle already drunk takes the new day, and the note too. A bottle taken away but not drunk yet goes out with take_bottles_out instead. A mistake is undone with put_bottles_back, which returns it to its case, or take_bottles_out. All or none. ${ANSWERS_BOTTLES}`,
            inputSchema: z.strictObject({
                bottleIds,
                date: dateParam(
                    "the day they were drunk, on the owner's calendar; left out, today on the server's clock, often in UTC"
                ),
                note: longText.describe('A note to add after the notes of each bottle.')
            }),
            outputSchema: output.writtenBottles,
            annotations: changes(false)
        },
        ({ bottleIds, date, note }) => markDrunk(bottleIds, date, note)
    ),

    writeTool(
        'move_bottles',
        {
            title: 'Move bottles',
            description: `Puts bottles in a case, keeping their availability: a bottle in the cellar moves there; for a bottle out of the cellar or drunk, it becomes the case that put_bottles_back returns it to. All or none: a case without room for the bottles in the cellar moves none. take_bottles_out and put_bottles_back change the availability. ${ANSWERS_BOTTLES}`,
            inputSchema: z.strictObject({
                bottleIds,
                caseId: id.describe('The id of the case, from get_free_space.')
            }),
            outputSchema: output.writtenBottles,
            annotations: changes(true)
        },
        ({ bottleIds, caseId }) => moveBottles(bottleIds, caseId)
    ),

    writeTool(
        'update_bottle_notes',
        {
            title: 'Change the notes of bottles',
            description: `Replaces the notes of bottles with notes, which loses the old ones, adds addedNote after them, or both. All or none: notes hold 5,000 characters at most, and a note that does not fit is refused with the bottles in the details. ${ANSWERS_BOTTLES}`,
            inputSchema: z
                .strictObject({
                    bottleIds,
                    notes: bottleChangesSchema.shape.notes.describe(
                        'Their new notes, in place of the old ones: empty or null removes them.'
                    ),
                    addedNote: longText.describe('A note to add after the notes of each bottle.')
                })
                .refine(
                    ({ notes, addedNote }) => notes !== undefined || addedNote !== null,
                    'Give notes, addedNote or both'
                ),
            outputSchema: output.writtenBottles,
            annotations: changes(false)
        },
        ({ bottleIds, notes, addedNote }) => changeBottleNotes(bottleIds, notes, addedNote)
    ),

    writeTool(
        'rate_wine',
        {
            title: 'Rate a wine',
            description:
                "Gives a wine the owner's rating, from 1 to 5, or removes it. The other fields of the wine stay; update_wine changes them.",
            inputSchema: z.strictObject({
                wineId: id.describe('The id of the wine, from search_wines.'),
                rating: rating
                    .nullable()
                    .describe('From 1 to 5, half points included: null removes the rating.')
            }),
            outputSchema: output.wineSummary,
            annotations: changes(true)
        },
        ({ wineId, rating }) => rateWine(wineId, rating)
    ),

    writeTool(
        'update_wine',
        {
            title: 'Change a wine',
            description:
                'Changes the fields given of a wine, as its form in the app does; the others stay, and null removes an optional one. rate_wine changes its rating, and its photos are changed in the app. Answers the wine as get_wine does.',
            inputSchema: z
                .strictObject({
                    wineId: id.describe('The id of the wine, from search_wines.'),
                    ...wineFields,
                    grapeVarieties: wine.grapeVarieties
                        .unwrap()
                        .describe('Its grapes, in place of the old ones: [] removes them.')
                })
                .partial()
                .required({ wineId: true })
                .refine(changesSomething, 'Give at least one field to change'),
            outputSchema: output.wineDetails,
            annotations: changes(true)
        },
        ({ wineId, ...changes }) => editWine(wineId, changes)
    ),

    writeTool(
        'update_producer',
        {
            title: 'Change a producer',
            description:
                'Changes the fields given of a producer, as its form in the app does; the others stay, and null removes an optional one. A new name is that of all its wines; a name that another producer has, capitals, accents and blanks aside, is refused: the owner merges two producers in the app. Its photo is changed in the app. Answers the producer as get_producer does.',
            inputSchema: z
                .strictObject({
                    producerId: id.describe('The id of the producer, from list_producers.'),
                    ...producerFields
                })
                .partial()
                .required({ producerId: true })
                .refine(changesSomething, 'Give at least one field to change'),
            outputSchema: output.producerDetails,
            annotations: changes(true)
        },
        ({ producerId, ...changes }) => editProducer(producerId, changes)
    ),

    writeTool(
        'update_bottles',
        {
            title: 'Change bottles',
            description: `Gives each bottle the fields given, the same for all: a price, a value, a vintage, their drinking window, a barcode…; the others stay, and null removes an optional one. All or none. Other changes have their own tools: notes with update_bottle_notes, the case with move_bottles, drunk with mark_bottles_drunk, out of or back in the cellar with take_bottles_out and put_bottles_back. ${ANSWERS_BOTTLES}`,
            inputSchema: z
                .strictObject({
                    bottleIds,
                    purchasePrice: bottle.purchasePrice.describe(
                        "The price of one bottle, in the cellar's currency."
                    ),
                    purchaseDate: dateParam('the day they were bought'),
                    currentValue: bottle.currentValue.describe(
                        "What one bottle is worth now, in the cellar's currency."
                    ),
                    currentValueDate: dateParam('the day currentValue was estimated'),
                    vintage: bottle.vintage.describe(
                        'Their vintage, a year: 0 or null for a wine without one.'
                    ),
                    optimum: bottle.optimum.describe('The year they are at their best.'),
                    drinkFrom: drinkFromParam,
                    drinkBefore: drinkBeforeParam,
                    formatId: id.describe('The id of their format, from list_choices.'),
                    originId: originParam,
                    barcode: bottle.barcode.describe(
                        'The barcode of the label, for a single bottle: no two bottles share one.'
                    )
                })
                .partial()
                .required({ bottleIds: true })
                .refine(changesSomething, 'Give at least one field to change'),
            outputSchema: output.writtenBottles,
            annotations: changes(true)
        },
        ({ bottleIds, ...changes }) => editBottles(bottleIds, changes)
    ),

    writeTool(
        'take_bottles_out',
        {
            title: 'Take bottles out of the cellar',
            description: `Takes bottles out of the cellar without drinking them yet, such as a bottle set aside for tonight's dinner or brought to friends: they become out_of_cellar, as in the app's status dialog, and each keeps its case as its formerLocation, without taking room there, for put_bottles_back. A bottle drunk is marked with mark_bottles_drunk. Also undoes mark_bottles_drunk made by mistake for a bottle no longer in the cellar: it loses its consumed date. All or none. ${ANSWERS_BOTTLES}`,
            inputSchema: z.strictObject({ bottleIds }),
            outputSchema: output.writtenBottles,
            annotations: changes(true)
        },
        ({ bottleIds }) => takeOut(bottleIds)
    ),

    writeTool(
        'put_bottles_back',
        {
            title: 'Put bottles back in the cellar',
            description: `Puts bottles back in the cellar (available): those taken out with take_bottles_out, or marked drunk by mistake, which lose their consumed date. caseId puts them all in that case; left out, each goes back to the case it left, its formerLocation, and one without any (drunk before Cellar 1.4.0, or never in a case) is back in the cellar without a place. All or none: a case without room for them takes none. move_bottles moves bottles already in the cellar. ${ANSWERS_BOTTLES}`,
            inputSchema: z.strictObject({
                bottleIds,
                caseId: optionalId.describe(
                    'The id of the case, from get_free_space. Left out, each bottle goes back to its formerLocation.'
                )
            }),
            outputSchema: output.writtenBottles,
            annotations: changes(true)
        },
        ({ bottleIds, caseId }) => putBack(bottleIds, caseId)
    ),

    writeTool(
        'update_wish',
        {
            title: 'Change a wish',
            description:
                'Changes how many bottles to buy, or the note, of a wish of the wishlist; its wine or text stays. Answers the wish as get_wishlist does.',
            inputSchema: z
                .strictObject({
                    wishId: id.describe('The id of the wish, from get_wishlist.'),
                    quantity: wishSchema.shape.quantity.describe(
                        'How many bottles to buy: null removes it.'
                    ),
                    note: wishSchema.shape.note.describe(
                        'The note, in place of the old one: null removes it.'
                    )
                })
                .partial()
                .required({ wishId: true })
                .refine(changesSomething, 'Give quantity, note or both'),
            outputSchema: output.wish,
            annotations: changes(true)
        },
        ({ wishId, ...changes }) => editWish(wishId, changes)
    ),

    writeTool(
        'delete_bottles',
        {
            title: 'Delete bottles',
            description:
                'Deletes bottles for good, such as bottles added by mistake: this cannot be undone, and they leave the history and the statistics. A bottle drunk is marked with mark_bottles_drunk, and one taken away with take_bottles_out: that is usually what the owner means. Ask the owner first. All or none.',
            inputSchema: z.strictObject({ bottleIds }),
            outputSchema: output.deletedBottles,
            annotations: changes(true)
        },
        ({ bottleIds }) => deleteBottles(bottleIds)
    )
];
