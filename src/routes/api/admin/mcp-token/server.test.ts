import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '#lib/server/db/index.js';
import { appSettings, mcpTokens } from '#lib/server/db/schema.js';
import { authenticateMcp } from '#lib/server/features/mcp/token.js';
import {
    createMcpToken,
    listMcpTokens,
    revokeMcpToken,
    updateMcpToken
} from '#lib/server/features/mcp/tokens.js';
import { hashToken } from '#lib/server/session.js';
import { MAX_MCP_TOKENS } from '#lib/shared/schemas/mcp-token.js';
import { fakeEvent } from '../../../../test/event';
import { document } from '../../../../test/openapi';
import { DELETE, POST, PUT } from './+server';

// The deprecated route of the versions that had a single token: what a script knows of it.

type Event = Parameters<typeof POST>[0];
const call = (handler: typeof POST, method: string, body?: unknown) =>
    handler(
        fakeEvent<Event>({
            method,
            path: '/api/admin/mcp-token',
            routeId: '/api/admin/mcp-token',
            body
        })
    );
const create = async (): Promise<string> => (await (await call(POST, 'POST')).json()).token;
const setWrite = async (write: boolean) => (await call(PUT, 'PUT', { write })).json();

/** The token that the route manages, as the list gives it. */
const single = () => listMcpTokens().find(({ id }) => id === 'mcp-token');

/** What a request to /mcp with `token` may do: nothing when it is refused. */
function accessWith(token: string) {
    const event = fakeEvent({ headers: { authorization: `Bearer ${token}` } });
    return authenticateMcp(event) ? undefined : event.locals.mcpAccess;
}

beforeEach(() => {
    db.delete(mcpTokens).run();
    db.delete(appSettings).run();
});

describe('/api/admin/mcp-token', () => {
    it('creates a token shown this once, and is read-only by default', async () => {
        const response = await call(POST, 'POST');
        const body = await response.json();

        expect(response.status).toBe(200);
        expect(body).toEqual({ token: expect.stringMatching(/^[\w-]{43}$/) });
        expect(listMcpTokens()).toEqual([
            {
                id: 'mcp-token',
                name: 'MCP token',
                sample: body.token.slice(-4),
                write: false,
                createdAt: expect.any(Date),
                lastUsedAt: null
            }
        ]);
    });

    it('allows or forbids changes, and keeps the choice for a new token', async () => {
        const first = await create();
        const allowed = await call(PUT, 'PUT', { write: true });

        expect(allowed.status).toBe(200);
        expect(await allowed.json()).toEqual({ hasToken: true, write: true });
        const second = await create();
        expect(second).not.toBe(first);
        expect(listMcpTokens()).toHaveLength(1);
        expect(single()).toMatchObject({ write: true, sample: second.slice(-4) });
        expect(await setWrite(false)).toEqual({ hasToken: true, write: false });
        expect(single()?.write).toBe(false);
    });

    it('gives a token that opens /mcp, until it is replaced or revoked', async () => {
        const first = await create();
        expect(accessWith(first)).toEqual({ write: false });
        await setWrite(true);
        expect(accessWith(first)).toEqual({ write: true });

        const second = await create();
        expect(accessWith(first)).toBeUndefined();
        expect(accessWith(second)).toEqual({ write: true });

        await call(DELETE, 'DELETE');
        expect(accessWith(second)).toBeUndefined();
        const third = await create();
        expect(accessWith(third)).toEqual({ write: true });

        revokeMcpToken('mcp-token');
        expect(accessWith(third)).toBeUndefined();
        expect(accessWith(await create())).toEqual({ write: false });
        expect([first, second, third].map(accessWith)).toEqual([undefined, undefined, undefined]);
    });

    it('replaces the token with a new one: its dates start again, its name stays', async () => {
        await create();
        const past = new Date('2026-01-01');
        db.update(mcpTokens).set({ createdAt: past, lastUsedAt: past, name: 'Script' }).run();

        await create();

        expect(single()).toMatchObject({ name: 'Script', lastUsedAt: null });
        expect(single()!.createdAt.getTime()).toBeGreaterThan(past.getTime());
    });

    it('takes the choice before there is a token, without creating one', async () => {
        expect(await setWrite(true)).toEqual({ hasToken: false, write: true });
        expect(listMcpTokens()).toEqual([]);

        await create();
        expect(single()?.write).toBe(true);
    });

    it('revokes the token, also when there is none, and keeps the choice for the next', async () => {
        await create();
        await setWrite(true);

        expect((await call(DELETE, 'DELETE')).status).toBe(204);
        expect(listMcpTokens()).toEqual([]);
        expect((await call(DELETE, 'DELETE')).status).toBe(204);
        await create();
        expect(single()?.write).toBe(true);
    });

    it('forgets the choice once the owner revokes the token by hand', async () => {
        await create();
        await setWrite(true);
        revokeMcpToken('mcp-token');

        await create();
        expect(single()?.write).toBe(false);
    });

    it('follows the rights that the owner gives its token in the list', async () => {
        await setWrite(true);
        await create();
        updateMcpToken('mcp-token', { write: false });

        await create();
        expect(single()?.write).toBe(false);
    });

    it('never touches the other tokens', async () => {
        const { token, id } = createMcpToken({ name: 'MCP token', write: false });
        const other = () =>
            db
                .select()
                .from(mcpTokens)
                .all()
                .find((row) => row.id === id);
        const before = other();
        expect(before?.hash).toBe(hashToken(token));

        await create();
        // Its usual name is taken.
        expect(single()?.name).toBe('MCP token (2)');
        await setWrite(true);
        await create();
        await call(DELETE, 'DELETE');
        await call(DELETE, 'DELETE');
        await setWrite(true);

        expect(other()).toEqual(before);
    });

    it('replaces its token at the limit, but cannot add one', async () => {
        for (let i = 1; i < MAX_MCP_TOKENS; i++)
            createMcpToken({ name: `Token ${i}`, write: false });
        await create();
        expect((await call(POST, 'POST')).status).toBe(200);

        await call(DELETE, 'DELETE');
        createMcpToken({ name: 'Last', write: false });
        const refused = await call(POST, 'POST');
        expect(refused.status).toBe(409);
        expect((await refused.json()).error.code).toBe('too_many_mcp_tokens');
    });

    it.each([
        ['no choice', {}],
        ['a choice that is not a boolean', { write: 'yes' }]
    ])('refuses %s, and changes nothing', async (_, body) => {
        await create();
        const before = listMcpTokens();

        expect((await call(PUT, 'PUT', body)).status).toBe(422);
        expect(listMcpTokens()).toEqual(before);
    });

    it('is deprecated in the OpenAPI description, unlike the routes that replace it', () => {
        const deprecated = Object.entries(document.paths).flatMap(([path, operations]) =>
            Object.entries(operations)
                .filter(([, operation]) => (operation as { deprecated?: boolean }).deprecated)
                .map(([method]) => `${method} ${path}`)
        );
        expect(deprecated.toSorted()).toEqual([
            'delete /api/admin/mcp-token',
            'post /api/admin/mcp-token',
            'put /api/admin/mcp-token'
        ]);
    });
});
