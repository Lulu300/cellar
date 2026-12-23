import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '#lib/server/db/index.js';
import { mcpTokens } from '#lib/server/db/schema.js';
import { hashToken } from '#lib/server/session.js';
import { MAX_MCP_TOKENS } from '#lib/shared/schemas/mcp-token.js';
import { fakeEvent } from '../../../../test/event';
import { expectOpenApiSuccess } from '../../../../test/openapi';
import { GET, POST } from './+server';
import { DELETE, PATCH } from './[id]/+server';

const ROUTE = '/api/admin/mcp-tokens';

const list = async () => {
    const response = await GET(
        fakeEvent<Parameters<typeof GET>[0]>({ path: ROUTE, routeId: ROUTE })
    );
    expectOpenApiSuccess('GET', ROUTE, response.clone(), 200);
    return response.json();
};
const post = (body: unknown) =>
    POST(
        fakeEvent<Parameters<typeof POST>[0]>({ method: 'POST', path: ROUTE, routeId: ROUTE, body })
    );
const create = async (body: unknown) => {
    const response = await post(body);
    expectOpenApiSuccess('POST', ROUTE, response.clone(), 201);
    return response.json();
};
const byId = (handler: typeof PATCH, method: string, id: string, body?: unknown) =>
    handler(
        fakeEvent<Parameters<typeof PATCH>[0]>({
            method,
            path: `${ROUTE}/${id}`,
            routeId: `${ROUTE}/[id]`,
            params: { id },
            body
        })
    );
const patch = (id: string, body: unknown) => byId(PATCH, 'PATCH', id, body);
const revoke = (id: string) => byId(DELETE, 'DELETE', id);

const errorOf = async (response: Response) => ({
    status: response.status,
    ...(await response.json()).error
});

beforeEach(() => {
    db.delete(mcpTokens).run();
});

describe('POST /api/admin/mcp-tokens', () => {
    it('creates a read-only token, whole in this answer only', async () => {
        const { token, ...created } = await create({ name: '  Claude on my phone ' });

        expect(token).toMatch(/^[\w-]{43}$/);
        expect(created).toEqual({
            id: expect.any(String),
            name: 'Claude on my phone',
            sample: token.slice(-4),
            write: false,
            createdAt: expect.any(String),
            lastUsedAt: null
        });
        expect(await list()).toEqual([created]);
        const [stored] = db.select().from(mcpTokens).all();
        expect(stored.hash).toBe(hashToken(token));
        expect(JSON.stringify(stored)).not.toContain(token);
        expect(JSON.stringify([created, await list()])).not.toContain(stored.hash);
    });

    it('creates a token that may write when asked, beside the others, the oldest first', async () => {
        await create({ name: 'Zed' });
        expect((await create({ name: 'Desktop', write: true })).write).toBe(true);

        const names = (await list()).map(({ name, write }: { name: string; write: boolean }) => [
            name,
            write
        ]);
        expect(names).toEqual([
            ['Zed', false],
            ['Desktop', true]
        ]);
    });

    it.each([
        ['no name', {}, 'name'],
        ['a blank name', { name: '  ' }, 'name'],
        ['a name over 100 characters', { name: 'a'.repeat(101) }, 'name'],
        ['rights that are not a boolean', { name: 'Claude', write: 'yes' }, 'write'],
        ['a field it does not know', { name: 'Claude', read: true }, '']
    ])('refuses %s, and creates nothing', async (_, body, path) => {
        expect(await errorOf(await post(body))).toMatchObject({
            status: 422,
            code: 'invalid_body',
            details: [{ path }]
        });
        expect(await list()).toEqual([]);
    });

    it('takes a name of 100 characters, as it is', async () => {
        const name = `<b>${'é'.repeat(97)}`;
        expect((await create({ name })).name).toBe(name);
    });

    it('refuses the name of another token', async () => {
        await create({ name: 'Claude' });

        expect(await errorOf(await post({ name: 'Claude ' }))).toMatchObject({
            status: 409,
            code: 'duplicate_name'
        });
        expect(await list()).toHaveLength(1);
    });

    it('refuses one token too many, and takes another once one is revoked', async () => {
        for (let i = 1; i <= MAX_MCP_TOKENS; i++) await create({ name: `Token ${i}` });

        expect(await errorOf(await post({ name: 'One more' }))).toMatchObject({
            status: 409,
            code: 'too_many_mcp_tokens',
            details: { max: 20 }
        });
        const tokens = await list();
        expect(tokens).toHaveLength(20);
        await revoke(tokens[0].id);
        await create({ name: 'One more' });
    });
});

describe('PATCH /api/admin/mcp-tokens/{id}', () => {
    it('changes the fields given only, and never the token', async () => {
        const { token, ...created } = await create({ name: 'Claude', write: true });

        const renamed = await patch(created.id, { name: ' Phone ' });
        expectOpenApiSuccess('PATCH', `${ROUTE}/[id]`, renamed.clone(), 200);
        expect(await renamed.json()).toEqual({ ...created, name: 'Phone' });
        expect(await (await patch(created.id, { write: false })).json()).toEqual({
            ...created,
            name: 'Phone',
            write: false
        });
        expect(await (await patch(created.id, {})).json()).toMatchObject({ name: 'Phone' });
        expect(await list()).toEqual([{ ...created, name: 'Phone', write: false }]);
        expect(db.select().from(mcpTokens).get()?.hash).toBe(hashToken(token));
    });

    it('refuses a blank name, the name of another token and a field it does not know', async () => {
        await create({ name: 'Desktop' });
        const { id } = await create({ name: 'Claude' });

        expect((await patch(id, { name: ' ' })).status).toBe(422);
        expect((await patch(id, { write: null })).status).toBe(422);
        expect((await patch(id, { hash: 'chosen' })).status).toBe(422);
        expect(await errorOf(await patch(id, { name: 'Desktop', write: true }))).toMatchObject({
            status: 409,
            code: 'duplicate_name'
        });
        expect((await patch(id, { name: 'Claude' })).status).toBe(200);
        expect((await list())[1]).toMatchObject({ name: 'Claude', write: false });
    });

    it('answers 404 for a token that does not exist', async () => {
        expect((await patch('none', { name: 'Claude' })).status).toBe(404);
        expect((await patch('none', {})).status).toBe(404);
    });
});

describe('DELETE /api/admin/mcp-tokens/{id}', () => {
    it('revokes that token only, once', async () => {
        const { id } = await create({ name: 'Claude' });
        await create({ name: 'Desktop' });

        const revoked = await revoke(id);
        expectOpenApiSuccess('DELETE', `${ROUTE}/[id]`, revoked, 204);
        expect((await list()).map(({ name }: { name: string }) => name)).toEqual(['Desktop']);
        expect((await revoke(id)).status).toBe(404);
    });
});
