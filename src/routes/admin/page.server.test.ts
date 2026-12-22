import { isRedirect } from '@sveltejs/kit';
import { describe, expect, it } from 'vitest';
import type { Session } from '#lib/server/db/schema.js';
import { fakeEvent } from '../../test/event';
import { insertBottles, insertWineDefinition } from '../../test/wine';
import { load as backups } from './backups/+page.server';
import { load as bottles } from './data/bottles/+page.server';
import { load as reference } from './data/[entity]/+page.server';
import { load as wines } from './data/wines/+page.server';
import { load as images } from './images/+page.server';
import { load as settings } from './settings/+page.server';

type AnyLoad = (event: never) => unknown;

const PAGES: [string, AnyLoad, Record<string, string>][] = [
    ['/admin/settings', settings, {}],
    ['/admin/backups', backups, {}],
    ['/admin/images', images, {}],
    ['/admin/data/wines', wines, {}],
    ['/admin/data/bottles', bottles, {}],
    ['/admin/data/[entity]', reference, { entity: 'countries' }]
];

/** The page load alone, as SvelteKit may run it when only the page's data is stale. */
function loadPage(
    load: AnyLoad,
    routeId: string,
    params: Record<string, string>,
    session: Session | null
) {
    const event = {
        ...fakeEvent({ path: routeId, routeId, params, session }),
        depends: () => {}
    };
    return Promise.resolve().then(() => load(event as never));
}

describe('the loads of the admin pages', () => {
    // SvelteKit may run a page load without its layout's (`__data.json?x-sveltekit-invalidated=001`),
    // so each one checks the session itself before reading anything.
    it.each(PAGES)(
        '%s sends a visitor without a session to the login',
        async (routeId, load, params) => {
            const failure = await loadPage(load, routeId, params, null).catch(
                (error: unknown) => error
            );

            expect(isRedirect(failure) && failure.location).toBe('/wines?login');
        }
    );

    it.each(PAGES)('%s loads its data with a session', async (routeId, load, params) => {
        const session = { tokenHash: 'hash', expiresAt: new Date() };

        expect(await loadPage(load, routeId, params, session)).toBeTypeOf('object');
    });

    it('gives the page of bottles that a link asks for', async () => {
        const definitionId = await insertWineDefinition();
        await insertBottles(definitionId, [
            { id: 'old', vintage: 2010, createdAt: new Date('2020-01-01') },
            ...Array.from({ length: 11 }, (_, i) => ({ id: `new${i}`, vintage: 2015 }))
        ]);
        const session = { tokenHash: 'hash', expiresAt: new Date() };
        const load = (query: string) =>
            loadPage(bottles, `/admin/data/bottles?${query}`, {}, session);

        expect(await load('search=chateau&vintage=2015&page=2')).toMatchObject({
            query: { search: 'chateau', format: '', vintage: '2015', availability: '' },
            items: [{ id: 'new10', wineName: 'Château Margaux' }],
            page: 2,
            total: 11,
            totalBottles: 12
        });
        expect(await load('vintage=old&availability=drunk&page=9')).toMatchObject({
            items: [{ id: 'new10' }, { id: 'old' }],
            page: 2,
            total: 12
        });
    });

    it('answers 404 for a table the admin does not edit', async () => {
        const session = { tokenHash: 'hash', expiresAt: new Date() };
        const failure = await loadPage(
            reference,
            '/admin/data/[entity]',
            { entity: 'sessions' },
            session
        ).catch((error: unknown) => error);

        expect(failure).toMatchObject({ status: 404 });
    });
});
