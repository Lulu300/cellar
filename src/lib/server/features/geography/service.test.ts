import { eq } from 'drizzle-orm';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { db } from '#lib/server/db/index.js';
import { countries, producers, regions } from '#lib/server/db/schema.js';
import { fakeEvent } from '../../../../test/event';
import { failWrites } from '../../../../test/failing-write';
import { regionHandlers } from './service';

const before = new Date('2020-01-01');
const timestamps = { createdAt: before, updatedAt: before };

const save = (id: string, body: { name: string; countryId: string }) =>
    regionHandlers.item.PUT(
        fakeEvent<Parameters<typeof regionHandlers.item.PUT>[0]>({
            method: 'PUT',
            path: `/api/regions/${id}`,
            params: { id },
            body
        })
    );

/** The country of each region and of each producer, by id. */
const places = () =>
    Object.fromEntries(
        [...db.select().from(regions).all(), ...db.select().from(producers).all()].map(
            ({ id, countryId }) => [id, countryId]
        )
    );

/** The producers changed since `before`. */
const changed = () =>
    db
        .select()
        .from(producers)
        .all()
        .filter(({ updatedAt }) => updatedAt.getTime() !== before.getTime())
        .map(({ id }) => id);

beforeAll(() => {
    db.insert(countries)
        .values([
            { id: 'fr', name: 'France', ...timestamps },
            { id: 'it', name: 'Italy', ...timestamps }
        ])
        .run();
});

beforeEach(() => {
    db.delete(producers).run();
    db.delete(regions).run();
    db.insert(regions)
        .values([
            { id: 'aosta', name: 'Aosta', countryId: 'fr', ...timestamps },
            { id: 'jura', name: 'Jura', countryId: 'fr', ...timestamps }
        ])
        .run();
    db.insert(producers)
        .values([
            { id: 'first', name: 'First', countryId: 'fr', regionId: 'aosta', ...timestamps },
            { id: 'second', name: 'Second', countryId: 'fr', regionId: 'aosta', ...timestamps },
            { id: 'neighbour', name: 'Next', countryId: 'fr', regionId: 'jura', ...timestamps },
            { id: 'no-region', name: 'No region', countryId: 'fr', ...timestamps }
        ])
        .run();
});

const unmoved = {
    aosta: 'fr',
    jura: 'fr',
    first: 'fr',
    second: 'fr',
    neighbour: 'fr',
    'no-region': 'fr'
};

describe('a region moved to another country', () => {
    // BUG-58: its producers stayed in the old country.
    it('takes its producers with it, and no other', async () => {
        const response = await save('aosta', { name: 'Aosta', countryId: 'it' });

        expect(response.status).toBe(200);
        expect(places()).toEqual({ ...unmoved, aosta: 'it', first: 'it', second: 'it' });
        expect(changed()).toEqual(['first', 'second']);
    });

    it('stays where it is with its producers when it cannot move', async () => {
        db.insert(regions).values({ id: 'other', name: 'Aosta', countryId: 'it' }).run();

        const missing = await save('aosta', { name: 'Aosta', countryId: 'nowhere' });
        const duplicate = await save('aosta', { name: 'Aosta', countryId: 'it' });

        expect([missing.status, duplicate.status]).toEqual([409, 409]);
        expect(places()).toEqual({ ...unmoved, other: 'it' });
    });

    it('stays where it is when one of its producers cannot follow', async () => {
        failWrites('UPDATE', 'producers', "NEW.id = 'second'");

        const response = await save('aosta', { name: 'Aosta', countryId: 'it' });

        expect(response.status).toBe(500);
        expect(places()).toEqual(unmoved);
    });
});

describe('a region saved in the same country', () => {
    it('leaves its producers as they are', async () => {
        await save('aosta', { name: 'Aosta Valley', countryId: 'fr' });

        expect(places()).toEqual(unmoved);
        expect(changed()).toEqual([]);
    });

    it('puts right the producers that an earlier move left in another country, or in none', async () => {
        db.update(regions).set({ countryId: 'it' }).run();
        db.update(producers).set({ countryId: null }).where(eq(producers.id, 'second')).run();

        await save('aosta', { name: 'Aosta', countryId: 'it' });

        expect(places()).toMatchObject({ first: 'it', second: 'it', neighbour: 'fr' });
    });
});
