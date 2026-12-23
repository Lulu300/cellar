import {
    createMcpHandler,
    McpServer,
    type AuthInfo,
    type McpRequestContext
} from '@modelcontextprotocol/server';
import { debugLogger } from '#lib/server/debug.js';
import { READ_TOOLS } from './read-tools';
import type { McpAccess } from './token';
import { WRITE_TOOLS } from './write-tools';

const INSTRUCTIONS = `Cellar manages a home wine cellar. A wine (name, producer, appellation, color…) has bottles. A producer, the estate or the house, is a list of its own, with its page in the app: its region, country, website, contact, description and wines. A wine gives its producer by name (producer) and by id (producerId); list_producers and get_producer read the producers. A bottle is "available" (in the cellar, most often in a case of a storage container), "out_of_cellar" (taken out, not drunk yet: set aside for a meal, brought to friends) or "consumed" (drunk). A bottle in the cellar gives its "location"; one out of the cellar or drunk gives its "formerLocation" instead, the case it left, where put_bottles_back returns it: the bottle is not in that case now. "optimum" is the year a bottle is at its best. "drinkFrom" and "drinkBefore" are the drinking window the owner gave a bottle, either one or both: the year (YYYY) or the month (YYYY-MM) from the start of which it can be drunk, and the one by the end of which they want it drunk. Without a drinkBefore, the optimum takes over: list_bottles_to_drink gives the bottles to drink soon and those ready to drink, as the app's page « To drink » lists them. Prices are numbers in the cellar's currency, which the app shows as euros; dates are YYYY-MM-DD. A field left out of the text of an answer is empty: its structured content gives it as null.

The tools that change the cellar run only when its owner allowed changes for this token, and each one writes all or nothing. They take the ids that the other tools give: a wine from search_wines, a bottle from get_wine, list_bottles or find_bottle_by_barcode, a case from get_free_space, a format, color, type, classification, origin, country or region from list_choices, an appellation from search_appellations, a producer from list_producers, a wish from get_wishlist. A bottle drunk is marked with mark_bottles_drunk, one taken away without being drunk with take_bottles_out; delete_bottles is only for bottles added by mistake.

A call that Cellar refuses answers why, then, when there is more to know, a line "Details: " followed by JSON: every unknown bottle id, the missing references of the first rejected row with their parameters (such as formatId or caseId, reporting only the first missing case in allocation order for add_bottles), the bottles whose notes would be too long, the bottles whose drinking window would end before it starts, the wish already there, or the id, name, capacity and bottles of a case without room.`;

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

    for (const register of [...READ_TOOLS, ...WRITE_TOOLS]) register(server, access);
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
