import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { RequestEvent } from '@sveltejs/kit';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '#lib/server/db/index.js';
import { countries, wishes } from '#lib/server/db/schema.js';
import {
    originHandlers,
    wineClassificationHandlers,
    wineColorHandlers,
    wineFormatHandlers,
    wineTypeHandlers
} from '#lib/server/features/catalog/service.js';
import { countryHandlers, regionHandlers } from '#lib/server/features/geography/service.js';
import {
    findOrCreateProducer,
    mergeProducers,
    producerHandlers,
    updateProducer
} from '#lib/server/features/producers/service.js';
import { DATA_DIR } from '#lib/server/paths.js';
import type { ReferencesDTO } from '#lib/shared/dto.js';
import { producerSchema } from '#lib/shared/schemas/producer.js';
import { fakeEvent } from '../../test/event';
import { backupZip, restore } from '../../test/restore';
import { insertBottles, insertProducer, insertWineDefinition } from '../../test/wine';
import { load as loadLayout } from '../+layout';
import { load as loadLayoutData } from '../+layout.server';
import { POST as createExport } from '../api/admin/create-export/+server';
import { POST as importCsv } from '../api/admin/import-csv/+server';
import { POST as importJson } from '../api/admin/import-json/+server';
import { GET } from './+server';

vi.mock('$app/env', async (original) => ({
    ...(await original<typeof import('$app/env')>()),
    browser: true
}));

type LayoutReferences = { version: string; lists?: ReferencesDTO };

/** What the load of the root layout gives: for a page, or for a reload of the data of a page. */
async function layoutReferences(isDataRequest: boolean): Promise<LayoutReferences> {
    const data = await loadLayoutData({
        ...fakeEvent<RequestEvent>(),
        depends: () => {},
        isDataRequest
    } as never);
    return (data as { references: LayoutReferences }).references;
}

const fetchLists = vi.fn(async () => GET(fakeEvent<Parameters<typeof GET>[0]>()));

/** The lists that a page of this browser shows, from what the server's load gave. */
async function shownLists(references: LayoutReferences): Promise<ReferencesDTO> {
    const data = await loadLayout({ data: { references }, fetch: fetchLists } as never);
    return (data as Record<string, ReferencesDTO>).references;
}

/** The lists shown after a reload of the data of the page. */
const reload = async () => shownLists(await layoutReferences(true));

const post = (handler: (event: never) => unknown, body: unknown) =>
    handler(fakeEvent({ method: 'POST', body }) as never) as Promise<Response>;

const names = (rows: { name: string }[]) => rows.map(({ name }) => name);
const producer = (name: string) => producerSchema.parse({ name });

let wine: string;

beforeAll(async () => {
    wine = await insertWineDefinition();
});

beforeEach(async () => {
    // As a page opened now: rendered by the server, with the lists
    await shownLists(await layoutReferences(false));
    fetchLists.mockClear();
});

describe('the reference lists of the root layout', () => {
    it('are in the page, then only their version in the reloads', async () => {
        const page = await layoutReferences(false);

        expect(names(page.lists!.countries)).toEqual(['France']);
        expect(page.lists!.regions).toEqual([
            { id: 'bdx', name: 'Bordeaux', countryId: 'fr', countryName: 'France' }
        ]);
        expect(await layoutReferences(true)).toEqual({ version: page.version });
    });

    it('are not sent again after a change of the stock or of the wishlist', async () => {
        const before = await reload();

        await insertBottles(wine, [{}, {}]);
        db.insert(wishes).values({ id: 'again', definitionId: wine }).run();

        expect(await reload()).toBe(before);
        expect(fetchLists).not.toHaveBeenCalled();
    });

    it.each([
        ['wineTypes', wineTypeHandlers],
        ['wineColors', wineColorHandlers],
        ['wineClassifications', wineClassificationHandlers],
        ['wineFormats', wineFormatHandlers],
        ['countries', countryHandlers],
        ['regions', regionHandlers],
        ['origins', originHandlers],
        ['producers', producerHandlers]
    ] as const)('follow a row of %s created, renamed then deleted', async (list, handlers) => {
        const fields = (name: string) =>
            list === 'regions' ? { name, countryId: 'fr' } : { name };
        const { row } = handlers.findOrCreate(fields('Made up'));
        expect(names((await reload())[list])).toContain('Made up');

        handlers.update(row.id, fields('Renamed'));
        const renamed = names((await reload())[list]);
        expect(renamed).toContain('Renamed');
        expect(renamed).not.toContain('Made up');

        handlers.remove(row.id);
        expect(names((await reload())[list])).not.toContain('Renamed');
        expect(fetchLists).toHaveBeenCalledTimes(3);
    });

    it('follow a producer renamed, and two merged', async () => {
        const keptId = await insertProducer('Clos Gardé');
        const mergedId = await insertProducer('Clos Fondu');
        expect(names((await reload()).producers)).toEqual(['Clos Fondu', 'Clos Gardé']);

        updateProducer(keptId, producer('Clos Restant'));
        expect(names((await reload()).producers)).toEqual(['Clos Fondu', 'Clos Restant']);

        mergeProducers({ keptId, mergedId, choices: {} });
        expect(names((await reload()).producers)).toEqual(['Clos Restant']);
    });

    it('follow a CSV import', async () => {
        const form = new FormData();
        form.append('files', new File(['name\nPortugal\n'], 'countries.csv', { type: 'text/csv' }));

        expect((await post(importCsv, form)).status).toBe(200);

        expect(names((await reload()).countries)).toEqual(['France', 'Portugal']);
    });

    it('follow a JSON import, then a restore', async () => {
        const exported = await post(createExport, {});
        const { filename } = (await exported.json()).files.zip;
        const zip = new File([readFileSync(path.join(DATA_DIR, filename))], filename, {
            type: 'application/zip'
        });
        findOrCreateProducer(producer('After the export'));
        expect(names((await reload()).producers)).toContain('After the export');

        const imported = await post(importJson, zip);
        expect(imported.status).toBe(200);
        expect(names((await reload()).producers)).not.toContain('After the export');

        const backup = backupZip((database) => {
            database.insert(countries).values({ id: 'it', name: 'Italy' }).run();
        });
        expect((await restore(backup)).status).toBe(200);
        expect(names((await reload()).countries)).toEqual(['Italy']);
    });

    it('come with their own version, when they change again before they are fetched', async () => {
        findOrCreateProducer(producer('First'));
        const reloaded = await layoutReferences(true);
        findOrCreateProducer(producer('Second'));

        const lists = await shownLists(reloaded);

        expect(names(lists.producers)).toEqual(expect.arrayContaining(['First', 'Second']));
        expect(await reload()).toBe(lists);
        expect(fetchLists).toHaveBeenCalledOnce();
    });

    it('are asked for again after a failure, which keeps no list out of date', async () => {
        findOrCreateProducer(producer('Third'));
        fetchLists.mockResolvedValueOnce(new Response(null, { status: 500 }));

        await expect(reload()).rejects.toMatchObject({ status: 500 });

        expect(names((await reload()).producers)).toContain('Third');
    });

    // SvelteKit then runs this load without the data of the server's.
    it('are left out of the error page of a page that does not exist', async () => {
        expect(await loadLayout({ data: null, fetch: fetchLists } as never)).toBeNull();
        expect(fetchLists).not.toHaveBeenCalled();
    });
});
