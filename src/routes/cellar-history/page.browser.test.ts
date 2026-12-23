import type { ComponentProps } from 'svelte';
import { describe, expect, it } from 'vitest';
import { page } from 'vitest/browser';
import { show } from '../../test/browser/render.svelte';
import { navigation, page as appPage } from '../../test/browser/sveltekit.svelte';
import HistoryPage from './+page.svelte';

type PageData = ComponentProps<typeof HistoryPage>['data'];

const drunk = {
    id: 'drunk',
    availability: 'consumed',
    vintage: 2015,
    format: null,
    purchaseDate: null,
    consumedDate: new Date('2025-12-24'),
    purchasePrice: 12.5,
    notes: 'With the roast',
    definition: {
        id: 'clos',
        name: 'Clos du Test',
        producer: null,
        color: 'Red',
        colorHex: '#7b1e2b'
    }
} as unknown as PageData['bottles'][number];

function showPage(fields: Partial<PageData> = {}) {
    appPage.url = new URL('/cellar-history?page=3&perPage=25', location.href);
    return show(HistoryPage, {
        params: {},
        data: {
            ...appPage.data,
            filter: 'all',
            bottles: [drunk],
            total: 60,
            page: 1,
            perPage: 25,
            sort: 'consumedDate',
            direction: 'desc',
            columns: ['definition', 'availability', 'consumedDate', 'format', 'purchasePrice'],
            ...fields
        } as unknown as PageData,
        form: undefined
    });
}

const filter = page.getByRole('combobox', { name: 'Filter:' });

/** The query that the page last went to. */
const lastQuery = () => {
    const [url] = (navigation.goto.mock.lastCall ?? []) as unknown[];
    return url instanceof URL ? url.search : undefined;
};

describe('the history of the cellar', () => {
    it.for([
        ['Consumed', 'consumed'],
        ['In the cellar', 'in_cave']
    ])('filters on "%s" from the first page, with the sort on screen', async ([label, value]) => {
        await showPage();

        await filter.click();
        await page.getByRole('option', { name: label }).click();

        expect(lastQuery()).toBe(`?perPage=25&filter=${value}&sort=consumedDate&dir=desc`);
    });

    it.for([
        ['all', 'All wines', 'All bottles (60 in all)'],
        ['in_cave', 'In the cellar', 'Wines in the cellar (60 in all)'],
        ['consumed', 'Consumed', 'Consumed wines (60 in all)']
    ] as const)('says what the filter "%s" shows', async ([value, label, title]) => {
        await showPage({ filter: value });

        await expect.element(filter).toHaveTextContent(label);
        await expect.element(page.getByText(title)).toBeVisible();
    });

    it('shows a bottle drunk, with its date and its note', async () => {
        await showPage();

        const row = page.getByRole('row').filter({ hasText: 'Clos du Test' });
        for (const text of ['Consumed', 'Dec 24, 2025', 'Standard', '€12.50', 'With the roast']) {
            await expect.element(row.getByRole('cell', { name: text, exact: true })).toBeVisible();
        }
    });

    it('sorts from the first page, turns pages and changes their size in the address', async () => {
        await showPage();

        await page.getByRole('button', { name: 'Consumed date' }).click();
        expect(lastQuery()).toBe('?perPage=25&sort=consumedDate&dir=asc');
        await page.getByRole('button', { name: 'Next' }).click();
        expect(lastQuery()).toBe('?page=2&perPage=25');
        await page.getByRole('combobox', { name: /per page/ }).click();
        await page.getByRole('option', { name: '50' }).click();

        expect(lastQuery()).toBe('?perPage=50');
    });

    it('says that nothing matches', async () => {
        await showPage({ bottles: [], total: 0 });

        await expect.element(page.getByRole('cell', { name: 'No bottles found' })).toBeVisible();
        await expect.element(page.getByRole('navigation')).not.toBeInTheDocument();
    });
});
