import { z } from 'zod';
import { getStatistics } from '#lib/server/features/bottles/service.js';
import { BottleAvailability } from '#lib/shared/bottle-availability.js';
import { TO_DRINK, type DrinkingRank } from '#lib/shared/drinking.js';
import { BARCODE_MAX_LENGTH } from '#lib/shared/schemas/bottle.js';
import { id, NAME_MAX_LENGTH } from '#lib/shared/schemas/common.js';
import * as output from './outputs';
import { dateParam } from './params';
import {
    bottlesByBarcode,
    bottlesToDrink,
    choices,
    freeSpace,
    listBottles,
    MAX_APPELLATIONS,
    producerWithWines,
    searchAppellations,
    searchProducers,
    searchWines,
    wineShortages,
    wineWithBottles,
    wishlist
} from './service';
import { readTool, type Tool } from './tool';

/** The most results that one search or list returns. */
const MAX_SEARCH_LIMIT = 200;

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

/** A year that bounds a search. */
const yearParam = (what: string) => z.int().min(0).max(9999).optional().describe(what);

/** The tools that only read, which tools/list gives first, in this order. */
export const READ_TOOLS: Tool[] = [
    readTool(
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
            outputSchema: output.winesFound
        },
        searchWines
    ),

    readTool(
        'get_wine',
        {
            title: 'Get a wine',
            description:
                'A wine with its description and target quantity, its bottles still owned (bottles: in the cellar or out of it) and its bottles drunk (consumed), with their dates and notes. A bottle in the cellar gives its location (container and case); one out of the cellar or drunk gives formerLocation, the case it left. Its bottle ids are what the bottle tools take.',
            inputSchema: z.object({
                wineId: id.describe('The id of the wine, as search_wines gives it.')
            }),
            outputSchema: output.wineDetails
        },
        ({ wineId }) => wineWithBottles(wineId)
    ),

    readTool(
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
            outputSchema: output.producersFound
        },
        searchProducers
    ),

    readTool(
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
            outputSchema: output.producerDetails
        },
        ({ producerId }) => producerWithWines(producerId)
    ),

    readTool(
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
            outputSchema: output.bottlesByBarcode
        },
        ({ barcode }) => bottlesByBarcode(barcode)
    ),

    readTool(
        'get_statistics',
        {
            title: 'Cellar statistics',
            description:
                "The figures of the statistics page: bottles by availability; the value of the bottles in the cellar (valueStats: their purchase prices, their current values, and each one's current value or else its purchase price, in the cellar's currency, with counts by source including unpriced bottles); and their numbers by type, color, country, region (top 10), vintage, decade and producer (top 10).",
            outputSchema: output.statistics
        },
        getStatistics
    ),

    readTool(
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
            outputSchema: output.bottlesFound
        },
        listBottles
    ),

    readTool(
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
            outputSchema: output.bottlesToDrink
        },
        bottlesToDrink
    ),

    readTool(
        'get_wine_shortage',
        {
            title: 'Wines to buy again',
            description:
                "The wines (wines) with fewer bottles in the cellar than their target quantity, the largest shortage (missing) first, with the average purchase price of their bottles still owned (averagePrice, in the cellar's currency). update_wine changes a target quantity.",
            outputSchema: output.shortages
        },
        wineShortages
    ),

    readTool(
        'get_wishlist',
        {
            title: 'Wishlist',
            description:
                'The wines the owner wants to buy (wishes), the newest first: each wish is a wine of the cellar (wine, with its bottles in the cellar, inCellar) or the name of a wine not in it yet (text), with how many bottles to buy (quantity) and a note. Its id is what update_wish and remove_wish take. get_wine_shortage lists the wines below their target quantity, which are another reason to buy.',
            outputSchema: output.wishlist
        },
        wishlist
    ),

    readTool(
        'get_free_space',
        {
            title: 'Free space in storage',
            description:
                'The room left (free) in each case of each storage container, in bottles, with the totals: a case holds its capacity in bottles in the cellar, and the bottles out of the cellar or drunk take no room there. The id of a case is what list_bottles, add_bottles, move_bottles and put_bottles_back take.',
            outputSchema: output.freeSpace
        },
        freeSpace
    ),

    readTool(
        'list_choices',
        {
            title: 'Lists to choose from',
            description:
                'The id and name of each bottle format, wine color, wine type, classification and origin (where bottles were bought), for the ids that add_wine, update_wine, add_bottles and update_bottles take, and of each country and region (with its country), for those of create_producer and update_producer. search_appellations gives the appellations.',
            outputSchema: output.choices
        },
        choices
    ),

    readTool(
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
            outputSchema: output.appellationsFound
        },
        ({ query }) => searchAppellations(query)
    )
];
