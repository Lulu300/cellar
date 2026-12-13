import {
    createMcpHandler,
    McpServer,
    type AuthInfo,
    type CallToolResult,
    type McpRequestContext,
    type ToolAnnotations,
    type ToolCallback
} from '@modelcontextprotocol/server';
import { z } from 'zod';
import { MissingReferenceError } from '#lib/server/db-errors.js';
import { debugLogger } from '#lib/server/debug.js';
import { getStatistics } from '#lib/server/features/bottles/service.js';
import type { ApiError } from '#lib/server/http/errors.js';
import { apiErrorOf } from '#lib/server/http/handler.js';
import { runAsWrite } from '#lib/server/write-gate.js';
import { BottleAvailability } from '#lib/shared/bottle-availability.js';
import { TO_DRINK, type DrinkingRank } from '#lib/shared/drinking.js';
import {
    BARCODE_MAX_LENGTH,
    bottleChangesSchema,
    bottleSchema,
    bulkBottleChangesSchema,
    newBottlesSchema,
    validAllocations
} from '#lib/shared/schemas/bottle.js';
import {
    id,
    longText,
    NAME_MAX_LENGTH,
    optionalDate,
    optionalId
} from '#lib/shared/schemas/common.js';
import { producerSchema } from '#lib/shared/schemas/producer.js';
import { rating, wineDefinitionSchema } from '#lib/shared/schemas/wine.js';
import { wishSchema } from '#lib/shared/schemas/wish.js';
import {
    addBottles,
    addProducer,
    addWine,
    bottlesByBarcode,
    bottlesToDrink,
    changeBottleNotes,
    choices,
    deleteBottles,
    editBottles,
    editProducer,
    editWine,
    editWish,
    freeSpace,
    listBottles,
    markDrunk,
    MAX_APPELLATIONS,
    moveBottles,
    addWish,
    producerWithWines,
    putBack,
    rateWine,
    removeWishById,
    searchAppellations,
    searchProducers,
    searchWines,
    takeOut,
    wineShortages,
    wineWithBottles,
    wishlist
} from './service';
import * as output from './outputs';
import { assertMcpWrite, ReadOnlyTokenError, type McpAccess } from './token';

/** The most results that one search or list returns. */
const MAX_SEARCH_LIMIT = 200;

const INSTRUCTIONS = `Cellar manages a home wine cellar. A wine (name, producer, appellation, color…) has bottles. A producer, the estate or the house, is a list of its own, with its page in the app: its region, country, website, contact, description and wines. A wine gives its producer by name (producer) and by id (producerId); list_producers and get_producer read the producers. A bottle is "available" (in the cellar, most often in a case of a storage container), "out_of_cellar" (taken out, not drunk yet: set aside for a meal, brought to friends) or "consumed" (drunk). A bottle in the cellar gives its "location"; one out of the cellar or drunk gives its "formerLocation" instead, the case it left, where put_bottles_back returns it: the bottle is not in that case now. "optimum" is the year a bottle is at its best. "drinkFrom" and "drinkBefore" are the drinking window the owner gave a bottle, either one or both: the year (YYYY) or the month (YYYY-MM) from the start of which it can be drunk, and the one by the end of which they want it drunk. Without a drinkBefore, the optimum takes over: list_bottles_to_drink gives the bottles to drink soon and those ready to drink, as the app's page « To drink » lists them. Prices are numbers in the cellar's currency, which the app shows as euros; dates are YYYY-MM-DD. A field left out of the text of an answer is empty: its structured content gives it as null.

The tools that change the cellar run only when its owner allowed changes for this token, and each one writes all or nothing. They take the ids that the other tools give: a wine from search_wines, a bottle from get_wine, list_bottles or find_bottle_by_barcode, a case from get_free_space, a format, color, type, classification, origin, country or region from list_choices, an appellation from search_appellations, a producer from list_producers, a wish from get_wishlist. A bottle drunk is marked with mark_bottles_drunk, one taken away without being drunk with take_bottles_out; delete_bottles is only for bottles added by mistake.

A call that Cellar refuses answers why, then, when there is more to know, a line "Details: " followed by JSON: every unknown bottle id, the missing references of the first rejected row with their parameters (such as formatId or caseId, reporting only the first missing case in allocation order for add_bottles), the bottles whose notes would be too long, the bottles whose drinking window would end before it starts, the wish already there, or the id, name, capacity and bottles of a case without room.`;

/** A tool that only reads: the client may call it without asking. */
const READ_ONLY: ToolAnnotations = { readOnlyHint: true, openWorldHint: false };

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

/** Leaves the empty fields out of an answer: an assistant reads every one of them. */
const withoutNulls = (_key: string, value: unknown) => (value === null ? undefined : value);

/**
 * The text of a refusal: its message, then the `details` that the API would answer with it, as
 * JSON on a line of their own. The message names a few of the bottles in cause; the details name
 * them all, or the wish already there, so that the assistant can act on them.
 */
function refusalText({ message, details }: { message: string; details?: unknown }): string {
    return details === undefined ? message : `${message}\nDetails: ${JSON.stringify(details)}`;
}

/** The parameters of the tools that the API names otherwise. */
const PARAMETER_OF_FIELD: Record<string, string> = {
    definitionId: 'wineId',
    storageCaseId: 'caseId'
};

/**
 * The refusal that the assistant reads: an unknown reference is named by the parameter it gave,
 * wineId rather than the API's definitionId.
 */
function toolRefusal(refusal: ApiError | ReadOnlyTokenError): ApiError | ReadOnlyTokenError {
    if (!(refusal instanceof MissingReferenceError)) return refusal;
    return new MissingReferenceError(
        refusal.missing.map(({ field, id }) => ({ field: PARAMETER_OF_FIELD[field] ?? field, id }))
    );
}

/**
 * The answer of a tool: what `read` returns, as structured content and as JSON text without the
 * empty fields, for the clients that read only the text; or the error to show the assistant. An
 * error that the API would answer, such as an unknown wine or a full case, and the refusal of a
 * read-only token say what went wrong; any other is logged and stays here.
 */
async function answer(
    tool: string,
    output: z.ZodType,
    read: () => unknown
): Promise<CallToolResult> {
    try {
        const structuredContent = await read();
        // The SDK refuses an answer that the schema does not describe, and says nothing in the
        // logs: the owner learns it here, since a write tool has written by then.
        const checked = output.safeParse(structuredContent);
        if (!checked.success) {
            console.error(
                `MCP tool ${tool} answered outside its outputSchema:`,
                checked.error.message
            );
        }
        const text = JSON.stringify(structuredContent, withoutNulls);
        return { content: [{ type: 'text', text }], structuredContent };
    } catch (error) {
        const refusal = error instanceof ReadOnlyTokenError ? error : apiErrorOf(error, 'POST');
        if (refusal)
            return {
                isError: true,
                content: [{ type: 'text', text: refusalText(toolRefusal(refusal)) }]
            };
        console.error(`MCP tool ${tool} failed:`, error);
        return { isError: true, content: [{ type: 'text', text: 'Internal server error' }] };
    }
}

/** What a tool takes: the arguments that its input schema reads, or nothing. */
type ArgumentsOf<Input> = Input extends z.ZodType ? z.output<Input> : void;

/** A tool as it is registered: what it takes, and what it answers when it succeeds. */
interface ToolConfig<Input, Output> {
    title: string;
    description: string;
    inputSchema?: Input;
    outputSchema: Output;
    annotations: ToolAnnotations;
}

/** What a tool that writes bottles answers, which its description ends with. */
const ANSWERS_BOTTLES =
    'Answers the bottles written (bottles), each with the ids of its wine (wineId), its case (caseId in the cellar, formerCaseId out of it) and its origin (originId).';

/** The bottles of a write tool, by the ids that the read tools give. */
const bottleIds = bulkBottleChangesSchema.shape.ids.describe(
    'The ids of the bottles, as get_wine, list_bottles or find_bottle_by_barcode give them.'
);

/** The page of a read tool that lists: how many results, and from which one. */
const pageParams = (what: string) => ({
    limit: z.int().min(1).max(MAX_SEARCH_LIMIT).default(50).describe(`The most ${what} to return.`),
    offset: z
        .int()
        .min(0)
        .default(0)
        .describe(
            `How many ${what} to skip, to read those after a first page: 0, then limit, then twice limit… until total.`
        )
});

// A tool that changes the fields given makes its arguments partial, but the ids of what it changes:
// a field that reads nothing as null, such as a producer, would otherwise clear it when left out.

/** Whether a write tool was given something to change besides the ids of what it changes. */
const changesSomething = (args: object) => Object.keys(args).length > 1;

const wine = wineDefinitionSchema.shape;

/** The fields of a wine that add_wine and update_wine take, but its rating and grapes. */
const wineFields = {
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
const producerFields = {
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
const originParam = optionalId.describe(
    'The id of where they were bought, from list_choices. An origin missing from list_choices is left out: the owner adds it in the app, then gives it with update_bottles.'
);

/** A day of a write tool. */
const dateParam = (what: string) => optionalDate.describe(`YYYY-MM-DD: ${what}.`);

/** A year that bounds a search. */
const yearParam = (what: string) => z.int().min(0).max(9999).optional().describe(what);

/** The start of the drinking window, « à partir de », as add_bottles and update_bottles take it. */
const drinkFromParam = bottleSchema.shape.drinkFrom.describe(
    'The start of their drinking window: the year, YYYY, or the month of a year, YYYY-MM, from the start of which they can be drunk, 2028 for "not before 2028". A window that would end before it starts is refused. null removes it.'
);

/** The end of the drinking window, « avant fin », as add_bottles and update_bottles take it. */
const drinkBeforeParam = bottleSchema.shape.drinkBefore.describe(
    'The end of their drinking window: the year, YYYY, or the month of a year, YYYY-MM, by the end of which to drink them. For "this month" or "this year", the current month or year with drinkFrom null, as the app does: a window that would end before it starts is refused. null removes it.'
);

/**
 * What the token of the request allows, which serveMcp hands to the server of the request:
 * read-only when it says nothing.
 */
const accessOf = (authInfo: AuthInfo | undefined): McpAccess => ({
    write: authInfo?.extra?.write === true
});

/** The MCP server of one request, with every tool: those that write refuse a read-only token. */
function createServer({ authInfo }: McpRequestContext): McpServer {
    const access = accessOf(authInfo);
    const server = new McpServer(
        { name: 'cellar', version: __APP_VERSION__ },
        { instructions: INSTRUCTIONS }
    );

    /**
     * Registers a tool, whose `run` returns what its output schema declares: TypeScript checks the
     * fields it builds, and the SDK checks the answer against the schema before it sends it.
     */
    function tool<Output extends z.ZodType, Input extends z.ZodType | undefined = undefined>(
        name: string,
        config: ToolConfig<Input, Output>,
        run: (args: ArgumentsOf<Input>) => z.output<Output> | Promise<z.output<Output>>
    ): void {
        // A tool without inputs is called with the context of the request alone: it gets nothing.
        const handle = (args: ArgumentsOf<Input>) =>
            answer(name, config.outputSchema, () =>
                run((config.inputSchema ? args : undefined) as ArgumentsOf<Input>)
            );
        server.registerTool(name, config, handle as ToolCallback<Input>);
    }

    /**
     * A write, refused to a read-only token, and while a restore, an import or a wipe holds the
     * writes. The write gate covers the write only.
     */
    function write<T>(change: () => T | Promise<T>): Promise<T> {
        assertMcpWrite(access);
        return runAsWrite(change);
    }

    tool(
        'search_wines',
        {
            title: 'Search wines',
            description:
                'Finds the wines of the cellar, sorted by name: the place to start, for the id of a wine that the other tools take. Each comes with how many of its bottles are in the cellar (inCellar) and out of it (outOfCellar), and the vintages of those in the cellar. total counts every wine found; offset reads past limit.',
            inputSchema: z.object({
                query: z
                    .string()
                    .max(NAME_MAX_LENGTH)
                    .optional()
                    .describe(
                        'Words that the wine must all hold, capitals, accents and the kind of apostrophe aside, in its name, producer, color, type, classification, appellation, region, country or grapes. Leave it out to list every wine.'
                    ),
                inCellarOnly: z
                    .boolean()
                    .default(false)
                    .describe('Only the wines with at least one bottle in the cellar.'),
                ...pageParams('wines')
            }),
            outputSchema: output.winesFound,
            annotations: READ_ONLY
        },
        searchWines
    );

    tool(
        'get_wine',
        {
            title: 'Get a wine',
            description:
                'A wine with its description and target quantity, its bottles still owned (bottles: in the cellar or out of it) and its bottles drunk (consumed), with their dates and notes. A bottle in the cellar gives its location (container and case); one out of the cellar or drunk gives formerLocation, the case it left. Its bottle ids are what the bottle tools take.',
            inputSchema: z.object({
                wineId: id.describe('The id of the wine, as search_wines gives it.')
            }),
            outputSchema: output.wineDetails,
            annotations: READ_ONLY
        },
        ({ wineId }) => wineWithBottles(wineId)
    );

    tool(
        'list_producers',
        {
            title: 'List producers',
            description:
                'The producers, the estates and houses of the wines, sorted by name, each with its region and country, how many wines it has (wineCount), its bottles in the cellar (inCellar) and drunk (consumed). Its id is what get_producer, update_producer, add_wine and update_wine take. total counts every producer found; offset reads past limit.',
            inputSchema: z.strictObject({
                query: z
                    .string()
                    .max(NAME_MAX_LENGTH)
                    .optional()
                    .describe(
                        'Words that the producer must all hold, capitals, accents and the kind of apostrophe aside, in its name, region or country. Leave it out to list every producer.'
                    ),
                ...pageParams('producers')
            }),
            outputSchema: output.producersFound,
            annotations: READ_ONLY
        },
        searchProducers
    );

    tool(
        'get_producer',
        {
            title: 'Get a producer',
            description:
                'A producer with every field (region, country and their ids, website, contact, description), what it counts as list_producers gives it, and its wines, each with its bottles in the cellar (inCellar) and drunk (consumed): get_wine gives the bottles of one of them.',
            inputSchema: z.strictObject({
                producerId: id.describe(
                    'The id of the producer, from list_producers or the producerId of a wine.'
                )
            }),
            outputSchema: output.producerDetails,
            annotations: READ_ONLY
        },
        ({ producerId }) => producerWithWines(producerId)
    );

    tool(
        'find_bottle_by_barcode',
        {
            title: 'Find a bottle by its barcode',
            description:
                'The bottles of a barcode (bottles), whatever their availability, each with its wine and its location or formerLocation: the code as given, then in other capitals, then the codes that end with it. bottles is empty when none has it. For a label that the owner reads out or scans.',
            inputSchema: z.object({
                barcode: z
                    .string()
                    .trim()
                    .min(1)
                    .max(BARCODE_MAX_LENGTH)
                    .describe('The barcode on the label, or its end.')
            }),
            outputSchema: output.bottlesByBarcode,
            annotations: READ_ONLY
        },
        ({ barcode }) => bottlesByBarcode(barcode)
    );

    tool(
        'get_statistics',
        {
            title: 'Cellar statistics',
            description:
                "The figures of the statistics page: bottles by availability; the value of the bottles in the cellar (valueStats: their purchase prices, their current values, and each one's current value or else its purchase price, in the cellar's currency, with counts by source including unpriced bottles); and their numbers by type, color, country, region (top 10), vintage, decade and producer (top 10).",
            outputSchema: output.statistics,
            annotations: READ_ONLY
        },
        getStatistics
    );

    tool(
        'list_bottles',
        {
            title: 'List bottles',
            description:
                'The bottles of the whole cellar, or of one case, each with its wine and its location or formerLocation, by availability, by day and by optimum year: what is in case B2, what was drunk this month, what is out of the cellar, what was bought last year, what is at its best now. The latest drunk first, then the latest bought. total counts every bottle found; offset reads past limit. get_wine gives the bottles of one wine, list_bottles_to_drink those to drink soon.',
            inputSchema: z.strictObject({
                caseId: z
                    .string()
                    .min(1)
                    .optional()
                    .describe(
                        'Only the bottles in the cellar that this case holds: an id of get_free_space. An unknown id is refused.'
                    ),
                availability: z
                    .enum(BottleAvailability)
                    .optional()
                    .describe(
                        'Only the bottles with this availability: available (in the cellar), out_of_cellar (taken out, not drunk) or consumed (drunk). Left out, every bottle.'
                    ),
                consumedFrom: dateParam('only the bottles drunk on this day or later'),
                consumedTo: dateParam('only the bottles drunk on this day or earlier'),
                purchasedFrom: dateParam('only the bottles bought on this day or later'),
                purchasedTo: dateParam('only the bottles bought on this day or earlier'),
                optimumFrom: yearParam(
                    'Only the bottles whose optimum is this year or later. A bottle without an optimum is left out once a bound is given.'
                ),
                optimumTo: yearParam(
                    'Only the bottles whose optimum is this year or earlier: the current year for those at their best now or past it.'
                ),
                ...pageParams('bottles')
            }),
            outputSchema: output.bottlesFound,
            annotations: READ_ONLY
        },
        listBottles
    );

    tool(
        'list_bottles_to_drink',
        {
            title: 'Bottles to drink soon',
            description:
                "The bottles in the cellar to drink soon and those ready to drink, the most urgent first, as the app's page « To drink » lists them, each with its rank, its wine and its location: which bottles to open first, which reds are at their best. late: its drinkBefore has passed, and it stays late until the owner changes or removes the date; this_month: its drinkBefore ends this month (a year alone in its December); this_year: it ends later this year; optimum_reached: its optimum is this year or earlier, and it has neither drinkBefore nor drinkFrom, or its window is open and ends after this year or never; ready: its window is open (drinkFrom this month or earlier) and ends after this year or never, and its optimum is after this year or it has none. The app's banner counts only late, this_month, this_year and optimum_reached. Within a rank, the earliest end first (the optimum for optimum_reached; a ready bottle with neither drinkBefore nor optimum last). Months and years are those of the server's clock. rank and colorId keep one rank, one color of wine; order optimum lists the oldest optimum first, as the app's page of the bottles to drink sorts them. Not listed: a bottle without a drinkFrom whose drinkBefore or optimum is after this year, and one whose window has not opened yet: list_bottles with optimumFrom and optimumTo finds bottles by optimum. update_bottles sets or removes drinkFrom and drinkBefore. total counts every bottle found; offset reads past limit.",
            inputSchema: z.strictObject({
                rank: z
                    .enum(TO_DRINK as [DrinkingRank, ...DrinkingRank[]])
                    .optional()
                    .describe('Only the bottles of this rank. Left out, every rank.'),
                colorId: id
                    .optional()
                    .describe(
                        'Only the bottles of wines of this color: an id of list_choices. An unknown id is refused.'
                    ),
                order: z
                    .enum(['urgency', 'optimum'])
                    .default('urgency')
                    .describe(
                        'urgency: the most urgent first, as the page « To drink ». optimum: the oldest optimum first, a tie in the order of urgency, a bottle without an optimum last.'
                    ),
                ...pageParams('bottles')
            }),
            outputSchema: output.bottlesToDrink,
            annotations: READ_ONLY
        },
        bottlesToDrink
    );

    tool(
        'get_wine_shortage',
        {
            title: 'Wines to buy again',
            description:
                "The wines (wines) with fewer bottles in the cellar than their target quantity, the largest shortage (missing) first, with the average purchase price of their bottles still owned (averagePrice, in the cellar's currency). update_wine changes a target quantity.",
            outputSchema: output.shortages,
            annotations: READ_ONLY
        },
        wineShortages
    );

    tool(
        'get_wishlist',
        {
            title: 'Wishlist',
            description:
                'The wines the owner wants to buy (wishes), the newest first: each wish is a wine of the cellar (wine, with its bottles in the cellar, inCellar) or the name of a wine not in it yet (text), with how many bottles to buy (quantity) and a note. Its id is what update_wish and remove_wish take. get_wine_shortage lists the wines below their target quantity, which are another reason to buy.',
            outputSchema: output.wishlist,
            annotations: READ_ONLY
        },
        wishlist
    );

    tool(
        'get_free_space',
        {
            title: 'Free space in storage',
            description:
                'The room left (free) in each case of each storage container, in bottles, with the totals: a case holds its capacity in bottles in the cellar, and the bottles out of the cellar or drunk take no room there. The id of a case is what list_bottles, add_bottles, move_bottles and put_bottles_back take.',
            outputSchema: output.freeSpace,
            annotations: READ_ONLY
        },
        freeSpace
    );

    tool(
        'list_choices',
        {
            title: 'Lists to choose from',
            description:
                'The id and name of each bottle format, wine color, wine type, classification and origin (where bottles were bought), for the ids that add_wine, update_wine, add_bottles and update_bottles take, and of each country and region (with its country), for those of create_producer and update_producer. search_appellations gives the appellations.',
            outputSchema: output.choices,
            annotations: READ_ONLY
        },
        choices
    );

    tool(
        'search_appellations',
        {
            title: 'Search appellations',
            description: `The appellations whose name, region and country hold every word of query, by name, with their id, region and country: at most ${MAX_APPELLATIONS}, total counting them all. Cellar knows only these: a missing one is added in the app.`,
            inputSchema: z.object({
                query: z
                    .string()
                    .max(NAME_MAX_LENGTH)
                    .describe(
                        'Words of the appellation, its region or its country, capitals, accents and the kind of apostrophe aside.'
                    )
            }),
            outputSchema: output.appellationsFound,
            annotations: READ_ONLY
        },
        ({ query }) => searchAppellations(query)
    );

    // The write tools: each one refuses a read-only token, and checks its arguments with the
    // rules of the API. An argument they do not know is refused, as PATCH /api/bottles refuses
    // a field: dropped, a misspelt one would leave the write done without it.

    tool(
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
        (wine) => write(() => addWine({ ...wine, imageId: null }))
    );

    tool(
        'create_producer',
        {
            title: 'Add a producer',
            description:
                'Adds a producer to the list, without wines: add_wine and update_wine give a wine its producer. Answers it as get_producer does, with created true. A producer that has this name already, capitals, accents and blanks aside, is answered instead, unchanged, with created false: update_producer changes its fields. add_wine also creates the producer of a name that none has; no tool deletes or merges producers, the owner does it in the app.',
            inputSchema: z.strictObject(producerFields),
            outputSchema: output.createdProducer,
            annotations: ADDS
        },
        (fields) => write(() => addProducer(fields))
    );

    tool(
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
        (bottles) => write(() => addBottles(bottles))
    );

    tool(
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
        ({ wineId, ...wish }) => write(() => addWish({ ...wish, definitionId: wineId }))
    );

    tool(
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
        ({ wishId }) => write(() => removeWishById(wishId))
    );

    tool(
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
        ({ bottleIds, date, note }) => write(() => markDrunk(bottleIds, date, note))
    );

    tool(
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
        ({ bottleIds, caseId }) => write(() => moveBottles(bottleIds, caseId))
    );

    tool(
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
        ({ bottleIds, notes, addedNote }) =>
            write(() => changeBottleNotes(bottleIds, notes, addedNote))
    );

    tool(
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
        ({ wineId, rating }) => write(() => rateWine(wineId, rating))
    );

    tool(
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
        ({ wineId, ...changes }) => write(() => editWine(wineId, changes))
    );

    tool(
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
        ({ producerId, ...changes }) => write(() => editProducer(producerId, changes))
    );

    const bottle = bottleChangesSchema.shape;
    tool(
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
        ({ bottleIds, ...changes }) => write(() => editBottles(bottleIds, changes))
    );

    tool(
        'take_bottles_out',
        {
            title: 'Take bottles out of the cellar',
            description: `Takes bottles out of the cellar without drinking them yet, such as a bottle set aside for tonight's dinner or brought to friends: they become out_of_cellar, as in the app's status dialog, and each keeps its case as its formerLocation, without taking room there, for put_bottles_back. A bottle drunk is marked with mark_bottles_drunk. Also undoes mark_bottles_drunk made by mistake for a bottle no longer in the cellar: it loses its consumed date. All or none. ${ANSWERS_BOTTLES}`,
            inputSchema: z.strictObject({ bottleIds }),
            outputSchema: output.writtenBottles,
            annotations: changes(true)
        },
        ({ bottleIds }) => write(() => takeOut(bottleIds))
    );

    tool(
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
        ({ bottleIds, caseId }) => write(() => putBack(bottleIds, caseId))
    );

    tool(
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
        ({ wishId, ...changes }) => write(() => editWish(wishId, changes))
    );

    tool(
        'delete_bottles',
        {
            title: 'Delete bottles',
            description:
                'Deletes bottles for good, such as bottles added by mistake: this cannot be undone, and they leave the history and the statistics. A bottle drunk is marked with mark_bottles_drunk, and one taken away with take_bottles_out: that is usually what the owner means. Ask the owner first. All or none.',
            inputSchema: z.strictObject({ bottleIds }),
            outputSchema: output.deletedBottles,
            annotations: changes(true)
        },
        ({ bottleIds }) => write(() => deleteBottles(bottleIds))
    );

    return server;
}

/**
 * Answers the requests to /mcp, without sessions: a new server for each request, which serves the
 * 2026-07-28 revision of the protocol and the earlier ones. The SDK reports some of the requests it
 * refuses, such as a malformed one: they are the client's errors, logged with DEBUG=mcp only.
 */
const mcpHandler = createMcpHandler(createServer, { onerror: debugLogger('mcp') });

/**
 * Answers a request to /mcp with what its token allows. The SDK hands `authInfo` to the server of
 * the request; the token itself stays out of it, so that nothing the SDK reports can show it.
 */
export function serveMcp(request: Request, access: McpAccess): Promise<Response> {
    const authInfo: AuthInfo = { token: '', clientId: 'cellar', scopes: [], extra: { ...access } };
    return mcpHandler.fetch(request, { authInfo });
}
