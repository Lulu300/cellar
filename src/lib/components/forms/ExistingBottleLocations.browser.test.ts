import { describe, expect, it } from 'vitest';
import { page } from 'vitest/browser';
import type { WineLocationsDTO } from '#lib/shared/dto.js';
import { show } from '../../../test/browser/render.svelte';
import { answerRequests, apiRefusal } from '../../../test/browser/requests';
import ExistingBottleLocations from './ExistingBottleLocations.svelte';

const locations = (definitionId: string, name: string, used: number): WineLocationsDTO => ({
    definitionId,
    totalBottles: 2,
    locations: [
        {
            ...{ container: 'A', case: name, caseId: name },
            ...{ count: 2, capacity: 6, totalBottlesInCase: used }
        }
    ]
});

const showLocations = () =>
    show(ExistingBottleLocations, {
        definitionId: 'clos',
        locations: null as WineLocationsDTO | null
    });

describe('ExistingBottleLocations', () => {
    it('shows the cases of the wine, with their room', async () => {
        const sent = answerRequests(Response.json(locations('clos', 'A1', 4)));
        const props = await showLocations();

        await expect.element(page.getByText('A → A1')).toBeVisible();
        await expect.element(page.getByText('4 of 6 places used')).toBeVisible();
        await expect.element(page.getByText('2 free')).toBeVisible();
        expect(props.locations).toEqual(locations('clos', 'A1', 4));
        expect(sent).toMatchObject([{ url: '/api/wines/clos/locations' }]);
    });

    it('says that the wine is in no case yet', async () => {
        answerRequests(Response.json({ ...locations('clos', 'A1', 0), locations: [] }));
        await showLocations();

        await expect.element(page.getByText(/^No bottles stored yet/)).toBeVisible();
    });

    it.each([
        ['answers', () => Response.json(locations('clos', 'A1', 4))],
        ['fails', () => apiRefusal(500, 'internal_error')]
    ])('keeps the cases of the wine chosen when that of another %s late', async (_, answer) => {
        const first = Promise.withResolvers<Response>();
        answerRequests(first.promise, Response.json(locations('mas', 'B1', 6)));
        const props = await showLocations();
        await expect.element(page.getByText('Loading locations…')).toBeVisible();

        props.definitionId = 'mas';
        await expect.element(page.getByText('A → B1')).toBeVisible();
        await expect.element(page.getByText('Full')).toBeVisible();
        const late = answer();
        first.resolve(late);
        await expect.poll(() => late.bodyUsed).toBe(true);
        await new Promise(requestAnimationFrame);

        await expect.element(page.getByText('A → B1')).toBeVisible();
        expect(props.locations?.definitionId).toBe('mas');
    });

    it('says that the cases could not be loaded, until another wine is chosen', async () => {
        answerRequests('lost', Response.json(locations('mas', 'B1', 4)));
        const props = await showLocations();
        const failure = page.getByText('The places of this wine could not be loaded.');

        await expect.element(failure).toBeVisible();
        expect(props.locations).toBeNull();
        props.definitionId = 'mas';

        await expect.element(page.getByText('A → B1')).toBeVisible();
        await expect.element(failure).not.toBeInTheDocument();
    });
});
