import type { ComponentProps } from 'svelte';
import { describe, expect, it } from 'vitest';
import { page } from 'vitest/browser';
import { ADMIN_DATA, CELLAR } from '#lib/shared/dependencies.js';
import { EMPTY_ADMIN_BOTTLE_QUERY } from '#lib/shared/schemas/bottle-list.js';
import { show, toast } from '../../../../test/browser/render.svelte';
import { answerRequests, apiRefusal } from '../../../../test/browser/requests';
import { navigation, page as appPage } from '../../../../test/browser/sveltekit.svelte';
import BottlesPage from './+page.svelte';

type PageData = ComponentProps<typeof BottlesPage>['data'];
type Bottle = PageData['items'][number];

const inCase: Bottle = {
    id: 'in-case',
    wineName: 'Clos du Test',
    producer: 'Domaine du Test',
    vintage: 2015,
    appellationName: 'Chinon',
    regionName: 'Loire',
    countryName: 'France',
    barcode: 'TEST001',
    formatName: 'Magnum',
    availability: 'available',
    originName: 'Gift',
    storageCaseName: 'Case A'
};
const drunk: Bottle = {
    ...inCase,
    id: 'drunk',
    wineName: 'Barolo du Test',
    producer: null,
    vintage: null,
    barcode: null,
    availability: 'consumed',
    storageCaseName: 'Case B'
};

function showBottles(fields: Partial<PageData> = {}) {
    appPage.url = new URL('/admin/data/bottles?page=2', location.href);
    return show(BottlesPage, {
        params: {},
        data: {
            ...appPage.data,
            query: EMPTY_ADMIN_BOTTLE_QUERY,
            items: [inCase, drunk],
            page: 1,
            total: 2,
            totalBottles: 2,
            vintages: [2015],
            references: {
                ...appPage.data.references,
                wineFormats: [{ id: 'magnum', name: 'Magnum' }]
            },
            ...fields
        } as PageData,
        form: undefined
    });
}

const row = (name: string) => page.getByRole('listitem').filter({ hasText: name });
const remove = row('Clos du Test').getByRole('button', { name: 'Delete' });
const question = page.getByRole('dialog', { name: 'Confirm' });

const lastQuery = () => {
    const [url] = (navigation.goto.mock.lastCall ?? []) as unknown[];
    return url instanceof URL ? url.search : undefined;
};

describe('the bottles of the administration', () => {
    it('are deleted once confirmed', async () => {
        await showBottles();
        const sent = answerRequests(new Response(null, { status: 204 }));

        await remove.click();
        await expect.element(question).toMatchTextContent('delete the bottle "Clos du Test 2015"');
        expect(sent).toEqual([]);
        await question.getByRole('button', { name: 'Delete' }).click();

        await expect.element(toast('Wine bottle deleted successfully')).toBeVisible();
        expect(sent).toMatchObject([{ method: 'DELETE', url: '/api/bottles/in-case' }]);
        expect(navigation.invalidate.mock.calls).toEqual([[ADMIN_DATA], [CELLAR]]);
    });

    it('stay when the question is declined', async () => {
        await showBottles();
        const sent = answerRequests();

        await remove.click();
        await question.getByRole('button', { name: 'Cancel' }).click();

        await expect.element(question).not.toBeInTheDocument();
        expect(sent).toEqual([]);
    });

    it('stay when the server refuses or cannot be reached, and can be deleted again', async () => {
        await showBottles();
        const pending = Promise.withResolvers<Response>();
        answerRequests('lost', apiRefusal(503, 'writes_held'), pending.promise);
        const confirmDeletion = async () => {
            await remove.click();
            await question.getByRole('button', { name: 'Delete' }).click();
        };

        await confirmDeletion();
        await expect.element(toast(/server could not be reached/)).toBeVisible();
        await confirmDeletion();
        await expect.element(toast(/restore/)).toBeVisible();
        expect(navigation.invalidate).not.toHaveBeenCalled();
        await confirmDeletion();
        await expect.element(remove).toBeDisabled();
        pending.resolve(new Response(null, { status: 204 }));

        await expect.element(toast('Wine bottle deleted successfully')).toBeVisible();
        await expect.element(remove).toBeEnabled();
    });

    it('say where they are, but for a drunk bottle, which left its case', async () => {
        await showBottles();

        await expect.element(row('Clos du Test 2015')).toMatchTextContent('Location: Case A');
        await expect
            .element(row('Clos du Test 2015'))
            .toMatchTextContent('Magnum • Available • Gift');
        await expect.element(row('Barolo du Test')).toMatchTextContent('Consumed');
        await expect.element(row('Barolo du Test')).not.toMatchTextContent('Case B');
    });

    it.each([
        ['All formats', 'Magnum', '?format=magnum'],
        ['All vintages', '2015', '?vintage=2015'],
        ['All availability', 'Consumed', '?availability=consumed']
    ])('are filtered by the server, from the first page: %s', async (name, option, query) => {
        await showBottles();

        await page.getByRole('combobox', { name }).click();
        await page.getByRole('option', { name: option }).click();

        expect(lastQuery()).toBe(query);
        await expect.element(page.getByRole('combobox', { name })).toHaveTextContent(option);
    });

    it('are searched by the server, and shown whole once the filters are cleared', async () => {
        await showBottles({
            query: { ...EMPTY_ADMIN_BOTTLE_QUERY, format: 'magnum', vintage: '2015' },
            items: [],
            total: 0
        });
        await expect.element(page.getByText('Nothing matches your search.')).toBeVisible();

        await page.getByRole('textbox', { name: 'Search bottles…' }).fill('clos');
        await expect.poll(lastQuery).toBe('?search=clos&format=magnum&vintage=2015');
        await page.getByRole('button', { name: 'Clear filters' }).click();

        expect(lastQuery()).toBe('?search=clos');
    });
});
