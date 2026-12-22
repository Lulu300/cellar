import { beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { CaseInventory } from '#lib/components/storage/case-inventory.svelte.js';
import { db } from '#lib/server/db/index.js';
import { wineBottles } from '#lib/server/db/schema.js';
import {
    createBottles,
    deleteWineBottle,
    updateWineBottle
} from '#lib/server/features/bottles/service.js';
import { createContainer } from '#lib/server/features/storage/service.js';
import type { BottleChanges } from '#lib/shared/schemas/bottle.js';
import { fakeEvent } from '../../../../../test/event';
import { bottleData, insertBottles, insertWineDefinition } from '../../../../../test/wine';
import { GET as getBottles } from '../../../bottles/+server';
import { GET } from './+server';

const inventoryOf = (id: string) =>
    GET(
        fakeEvent<Parameters<typeof GET>[0]>({
            path: `/api/storage-cases/${id}/inventory`,
            routeId: '/api/storage-cases/[id]/inventory',
            params: { id }
        })
    );

const definitionId = await insertWineDefinition();
const { cases } = createContainer({ name: 'Rack', cases: ['1', '2'], caseCapacities: [6, 6] });
const [here, there] = cases.map(({ id }) => id);

beforeEach(async () => {
    db.delete(wineBottles).run();
    await insertBottles(definitionId, [
        { id: 'here', barcode: 'CV1', storageCaseId: here, vintage: 2015 },
        { id: 'bare', barcode: null, storageCaseId: here },
        { id: 'there', barcode: 'CV2', storageCaseId: there, vintage: 2018 },
        { id: 'loose', barcode: 'CV3', storageCaseId: null },
        { id: 'loose and bare', barcode: null, storageCaseId: null },
        { id: 'out', barcode: 'CV4', storageCaseId: here, availability: 'out_of_cellar' },
        { id: 'drunk', barcode: 'cv1', storageCaseId: here, availability: 'consumed' }
    ]);
});

describe('GET /api/storage-cases/[id]/inventory', () => {
    it('gives the bottles of the case in full and every other label as a short row', async () => {
        const response = await inventoryOf(here);

        expect(response.status).toBe(200);
        const { bottles, labels, wines, cases } = await response.json();
        const inCase = await (
            await getBottles(
                fakeEvent<Parameters<typeof getBottles>[0]>({ path: '/?id=here&id=bare' })
            )
        ).json();
        expect(bottles).toHaveLength(2);
        expect(bottles).toEqual(expect.arrayContaining(inCase));
        const place = (id: string) => cases.findIndex((row: { id: string }) => row.id === id);
        expect(labels).toHaveLength(4);
        expect(labels).toEqual(
            expect.arrayContaining([
                ['CV2', 'here', 2018, 0, 'Bottle', place(there), 'available'],
                ['CV3', 'oose', null, 0, 'Bottle', null, 'available'],
                ['CV4', 'out', null, 0, 'Bottle', place(here), 'out_of_cellar'],
                ['cv1', 'runk', null, 0, 'Bottle', place(here), 'consumed']
            ])
        );
        expect(wines).toEqual([{ name: 'Château Margaux', producer: null, color: 'Red' }]);
        expect(cases).toHaveLength(2);
        expect(cases).toContainEqual({ id: there, name: 'Rack2' });
    });

    it('answers 404 for a case that does not exist', async () => {
        const response = await inventoryOf('no-such-case');

        expect(response.status).toBe(404);
        expect((await response.json()).error.code).toBe('not_found');
    });
});

describe('a count while a second session changes the cellar', () => {
    /** The count of the dialog, on the real routes. */
    async function openCount() {
        const inventory = new CaseInventory(here, async <T>(url: string) => {
            const path = new URL(url, 'http://localhost').pathname;
            const response =
                path === '/api/bottles'
                    ? await getBottles(fakeEvent<Parameters<typeof getBottles>[0]>({ path: url }))
                    : await inventoryOf(path.split('/')[3]);
            expect(response.status).toBe(200);
            return (await response.json()) as T;
        });
        await inventory.load();
        return inventory;
    }
    /** What the count shows. */
    const shown = ({ results }: CaseInventory) => ({
        found: results.found.map(({ id }) => id),
        // Without its id when only its label is known
        unexpected: results.unexpected.map(({ id, barcode }) => id ?? barcode),
        unknown: results.unknown
    });

    it('lets a bottle move only while it still is what the count shows', async () => {
        const inventory = await openCount();
        inventory.scan('CV2');
        const [scanned] = inventory.results.unexpected;
        expect(await inventory.recheck(scanned)).toMatchObject({ id: 'there' });

        const stored = db.select().from(wineBottles).where(eq(wineBottles.id, 'there')).get()!;
        const { barcode, storageCaseId, availability } = stored;
        const changes: BottleChanges[] = [
            { storageCaseId: here },
            { storageCaseId: null },
            { availability: 'consumed' },
            { barcode: 'CV9' }
        ];
        for (const change of changes) {
            updateWineBottle('there', change);
            expect(await inventory.recheck(scanned), JSON.stringify(change)).toBeNull();
            updateWineBottle('there', { barcode, storageCaseId, availability });
        }
        expect(await inventory.recheck(scanned)).not.toBeNull();

        // The label goes to another bottle that looks the same in every way.
        updateWineBottle('there', { barcode: null });
        updateWineBottle('loose', { barcode, storageCaseId, vintage: stored.vintage });
        expect(await inventory.recheck(scanned)).toBeNull();
        // The count then shows that bottle, which can move once seen.
        const [reassigned] = inventory.results.unexpected;
        expect(await inventory.recheck(reassigned)).toMatchObject({ id: 'loose' });
        deleteWineBottle('loose');
        expect(await inventory.recheck(reassigned)).toBeNull();
    });

    it('checks a ticked bottle that left the case by its id, whatever its label becomes', async () => {
        const inventory = await openCount();
        inventory.toggle(inventory.expected.find(({ id }) => id === 'here')!);
        updateWineBottle('here', { storageCaseId: there });
        await inventory.load();
        const [moved] = inventory.results.unexpected;
        expect(await inventory.recheck(moved)).toMatchObject({ id: 'here' });
        updateWineBottle('here', { barcode: null });
        expect(await inventory.recheck(moved)).toBeNull();
    });

    // The move may then be cancelled: the rest of the count is up to date all the same.
    it('brings the whole count up to date when it checks one unchanged bottle', async () => {
        const inventory = await openCount();
        inventory.scan('CV2');
        inventory.scan('NEW1');
        const [scanned] = inventory.results.unexpected;
        updateWineBottle('bare', { availability: 'consumed' });
        updateWineBottle('loose and bare', { barcode: 'NEW1' });

        expect(await inventory.recheck(scanned)).toMatchObject({ id: 'there' });
        expect(inventory.expected.map(({ id }) => id)).toEqual(['here']);
        expect(shown(inventory)).toEqual({ found: [], unexpected: ['CV2', 'NEW1'], unknown: [] });
    });

    it('shows a bottle that the second session already moved here as found once loaded again', async () => {
        const inventory = await openCount();
        inventory.scan('CV2');
        inventory.scan('CV2');
        inventory.scan('UNKNOWN');
        updateWineBottle('there', { storageCaseId: here });
        await inventory.load();

        expect(shown(inventory)).toEqual({
            found: ['there'],
            unexpected: [],
            unknown: ['UNKNOWN']
        });
        expect(inventory.results.repeats).toBe(1);
        expect(inventory.expected).toHaveLength(3);
    });

    it('knows a bottle created or relabelled meanwhile once loaded again, scanned before or after', async () => {
        const inventory = await openCount();
        inventory.scan('NEW1');
        inventory.scan('CV2');
        const add = (barcode: string, storageCaseId: string) =>
            createBottles(bottleData(definitionId, { barcode, storageCaseId }), 1)[0].id;
        const first = add('NEW1', here);
        add('NEW2', there);
        // CV2 goes from a bottle of the other case to the one without a label here.
        updateWineBottle('there', { barcode: 'CV8' });
        updateWineBottle('bare', { barcode: 'CV2' });
        expect(shown(inventory)).toEqual({
            found: [],
            unexpected: ['CV2'],
            unknown: ['NEW1']
        });

        await inventory.load();
        inventory.scan('NEW2');
        inventory.scan('CV8');

        const { found, ...rest } = shown(inventory);
        expect(found.toSorted()).toEqual([first, 'bare'].toSorted());
        expect(rest).toEqual({ unexpected: ['NEW2', 'CV8'], unknown: [] });
    });

    it('keeps the tick of a bottle without a label that left the case, and drops a deleted one', async () => {
        const inventory = await openCount();
        inventory.toggle(inventory.expected.find(({ id }) => id === 'bare')!);
        updateWineBottle('bare', { storageCaseId: there });
        await inventory.load();
        expect(shown(inventory)).toMatchObject({ found: [], unexpected: ['bare'] });
        const [moved] = inventory.results.unexpected;
        expect(await inventory.recheck(moved)).toMatchObject({ id: 'bare', barcode: null });
        updateWineBottle('bare', { storageCaseId: null });
        expect(await inventory.recheck(moved)).toBeNull();

        deleteWineBottle('bare');
        await inventory.load();
        expect(shown(inventory)).toMatchObject({ found: [], unexpected: [], unknown: [] });
    });

    // CV1 is here, cv1 was drunk: the admin's bulk entry would offer both.
    it('takes a code for the one bottle that has it exactly, a consumed one included', async () => {
        const inventory = await openCount();
        inventory.scan('CV1');
        expect(shown(inventory)).toEqual({ found: ['here'], unexpected: [], unknown: [] });
        inventory.scan('cv1');
        inventory.scan('1');
        expect(shown(inventory)).toEqual({
            found: ['here'],
            unexpected: ['cv1'],
            unknown: ['1']
        });
        expect(inventory.results.unexpected[0]).toMatchObject({
            availability: 'consumed',
            storageCase: { id: here, name: 'Rack1' }
        });
        expect(inventory.results.repeats).toBe(0);
    });
});
