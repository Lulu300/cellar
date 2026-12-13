import { render } from 'svelte/server';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import BottlePickingList from '#lib/components/bottles/BottlePickingList.svelte';
import { createBottles } from '#lib/server/features/bottles/service.js';
import { createContainer } from '#lib/server/features/storage/service.js';
import { BottleAvailability } from '#lib/shared/bottle-availability.js';
import { fakeEvent } from '../../test/event';
import { useLocale } from '../../test/locale';
import { bottleData, insertWineDefinition } from '../../test/wine';
import type { PageProps, PageServerData } from './$types';
import { load } from './+page.server';
import Page from './+page.svelte';

vi.mock('$app/state', () => ({ page: { url: new URL('http://localhost/to-drink?view=wine') } }));

type Event = Parameters<typeof load>[0];

function loadPage() {
    const event = fakeEvent<Event>({ path: '/to-drink', routeId: '/to-drink' });
    return load({ ...event, depends: () => {} } as Event) as PageServerData;
}

let late: string, thisMonth: string, optimum: string, oldOptimum: string;

beforeAll(async () => {
    vi.useFakeTimers({ now: new Date(2026, 10, 15), toFake: ['Date'] });
    const definitionId = await insertWineDefinition();
    const add = (fields: Record<string, unknown>) =>
        createBottles(bottleData(definitionId, fields), 1)[0].id;
    const { cases } = createContainer({ name: 'Rack', cases: ['2'], caseCapacities: [3] });
    optimum = add({ optimum: 2024, vintage: 2018, storageCaseId: cases[0].id });
    late = add({ drinkBefore: '2026-09' });
    oldOptimum = add({ optimum: 2012 });
    thisMonth = add({ drinkBefore: '2026-11' });
    add({ drinkBefore: '2027' });
    add({});
    add({ drinkBefore: '2026-10', availability: BottleAvailability.OUT_OF_CELLAR });
    add({
        drinkBefore: '2026-10',
        availability: BottleAvailability.CONSUMED,
        consumedDate: '2026-10-20'
    });
});

afterAll(() => vi.useRealTimers());

describe('the load of /to-drink', () => {
    it('gives every bottle in the cellar to drink soon, the most urgent first, with its rank', () => {
        const { bottles } = loadPage();

        expect(bottles.map(({ id, rank }) => [id, rank])).toEqual([
            [late, 'late'],
            [thisMonth, 'this_month'],
            [oldOptimum, 'optimum_reached'],
            [optimum, 'optimum_reached']
        ]);
    });

    it('gives each bottle its wine, with the colour the filter reads', () => {
        const [bottle] = loadPage().bottles;

        expect(bottle.definition).toMatchObject({
            id: 'margaux',
            name: 'Château Margaux',
            colorId: 'red',
            color: 'Red'
        });
    });
});

it('counts two wines across their four vintage groups', () => {
    useLocale('fr');
    const data = loadPage();
    data.bottles = data.bottles.map((bottle, i) => ({
        ...bottle,
        vintage: i % 2 ? 2018 : 2022,
        definition: { ...bottle.definition, id: i < 2 ? 'one' : 'two' }
    }));
    const { body } = render(Page, { props: { data } as PageProps });
    expect(body).toContain('2 vins (4 bouteilles au total)');
    expect(body).toContain('Par vin et millésime');
});

it('identifies every bottle in the same order during review and confirmation', () => {
    useLocale('fr');
    const { bottles } = loadPage();
    const scope = { hidden: new Set([optimum]), otherPages: new Set([late]) };
    const props = { bottles, scope };
    const review = render(BottlePickingList, { props: { ...props, onRemove: () => {} } }).body;
    const confirmation = render(BottlePickingList, { props }).body;
    for (const body of [review, confirmation]) {
        expect(body).toContain('Rack · Rack2');
        expect(body).toContain('Château Margaux 2018');
        expect(body).toContain('Red · Bottle');
        expect(body).toContain('Masquée par les filtres');
        expect(body).toContain('Sur une autre page');
        expect(body).toContain('Sans emplacement');
        expect(body.indexOf('Rack · Rack2')).toBeLessThan(body.indexOf('Sans emplacement'));
    }
    expect(review).toContain('Retirer de la sélection · Château Margaux 2018 · Rack · Rack2');
    expect(confirmation).not.toContain('Retirer de la sélection');
});
