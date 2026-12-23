import type {
    CallToolResult,
    McpServer,
    ToolAnnotations,
    ToolCallback
} from '@modelcontextprotocol/server';
import type { z } from 'zod';
import { MissingReferenceError } from '#lib/server/db-errors.js';
import type { ApiError } from '#lib/server/http/errors.js';
import { apiErrorOf } from '#lib/server/http/handler.js';
import { runAsWrite } from '#lib/server/write-gate.js';
import { assertMcpWrite, ReadOnlyTokenError, type McpAccess } from './token';

/** A tool that only reads: the client may call it without asking. */
const READ_ONLY: ToolAnnotations = { readOnlyHint: true, openWorldHint: false };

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

/** What a tool answers when it succeeds. */
type Answered<Output extends z.ZodType> = z.output<Output> | Promise<z.output<Output>>;

/** A tool as it is registered: what it takes, and what it answers when it succeeds. */
interface ToolConfig<Input, Output> {
    title: string;
    description: string;
    inputSchema?: Input;
    outputSchema: Output;
    annotations: ToolAnnotations;
}

/** A tool, which registers itself on the server of a request with what the token allows. */
export type Tool = (server: McpServer, access: McpAccess) => void;

/**
 * A tool, whose `run` returns what its output schema declares: TypeScript checks the fields it
 * builds, and the SDK checks the answer against the schema before it sends it.
 */
function tool<Output extends z.ZodType, Input extends z.ZodType | undefined>(
    name: string,
    config: ToolConfig<Input, Output>,
    run: (args: ArgumentsOf<Input>, access: McpAccess) => Answered<Output>
): Tool {
    return (server, access) => {
        // A tool without inputs is called with the context of the request alone: it gets nothing.
        const handle = (args: ArgumentsOf<Input>) =>
            answer(name, config.outputSchema, () =>
                run((config.inputSchema ? args : undefined) as ArgumentsOf<Input>, access)
            );
        server.registerTool(name, config, handle as ToolCallback<Input>);
    };
}

/** A tool that only reads, open to every token. */
export function readTool<Output extends z.ZodType, Input extends z.ZodType | undefined = undefined>(
    name: string,
    config: Omit<ToolConfig<Input, Output>, 'annotations'>,
    run: (args: ArgumentsOf<Input>) => Answered<Output>
): Tool {
    return tool(name, { ...config, annotations: READ_ONLY }, (args) => run(args));
}

/**
 * A tool that writes, refused to a read-only token, and while a restore, an import or a wipe holds
 * the writes. The write gate covers the write only.
 */
export function writeTool<
    Output extends z.ZodType,
    Input extends z.ZodType | undefined = undefined
>(
    name: string,
    config: ToolConfig<Input, Output>,
    run: (args: ArgumentsOf<Input>) => Answered<Output>
): Tool {
    return tool(name, config, (args, access) => {
        assertMcpWrite(access);
        return runAsWrite(() => run(args));
    });
}
