import { beforeAll, describe, expect, it } from 'vitest';
import { wineOptions } from '#lib/components/forms/bottle-options.js';
import { db } from '#lib/server/db/index.js';
import { wineDefinitions } from '#lib/server/db/schema.js';
import type { DefinitionDTO, DefinitionNameDTO } from '#lib/shared/dto.js';
import { fakeEvent } from '../../../test/event';
import { insertProducer, insertWineDefinition } from '../../../test/wine';
import { GET as getDefinitions } from '../definitions/+server';
import { GET } from './+server';

/** The rows that a GET of the API answers to anyone, without a session. */
async function list<T, E>(handler: (event: E) => unknown, path: string): Promise<T[]> {
    const response = (await handler(fakeEvent({ path }) as E)) as Response;
    return response.json();
}
const names = () =>
    list<DefinitionNameDTO, Parameters<typeof GET>[0]>(GET, '/api/definition-names');
const definitions = () =>
    list<DefinitionDTO, Parameters<typeof getDefinitions>[0]>(getDefinitions, '/api/definitions');

const addWine = (id: string, name: string, producerId: string | null = null) =>
    db
        .insert(wineDefinitions)
        .values({ id, name, producerId, appellationId: 'mgx', typeId: 'still', colorId: 'red' });

beforeAll(async () => {
    await insertWineDefinition();
    const producerId = await insertProducer('Domaine');
    await addWine('first-twin', 'Tradition', producerId);
    await addWine('second-twin', 'Tradition', producerId);
});

describe('GET /api/definition-names', () => {
    it('gives only what the wine selector shows', async () => {
        expect(await names()).toContainEqual({
            id: 'first-twin',
            name: 'Tradition',
            producer: 'Domaine',
            color: 'Red',
            appellationName: 'Margaux'
        });
    });

    // The bottle form made its choices from GET /api/definitions before.
    it('gives the same choices, in the same order, as every whole wine', async () => {
        const choices = wineOptions(await names());

        expect(choices).toEqual(wineOptions(await definitions()));
        expect(new Set(choices.map(({ name }) => name)).size).toBe(3);
    });

    it('lists a wine added a moment ago', async () => {
        await names();
        await addWine('new', 'Just added');

        expect(await names()).toContainEqual(expect.objectContaining({ id: 'new' }));
    });
});
