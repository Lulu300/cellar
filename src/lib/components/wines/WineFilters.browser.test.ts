import { beforeEach, describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { emptyWineFilters, type WineListQuery } from '#lib/utils/wine-filters.js';
import { show } from '../../../test/browser/render.svelte';
import { page as appPage } from '../../../test/browser/sveltekit.svelte';
import WineFilters from './WineFilters.svelte';

const query: WineListQuery = { ...emptyWineFilters, sort: 'name', dir: 'asc', view: '' };

const field = (name: string) => page.getByRole('combobox', { name, exact: true });
const option = (name: string) => page.getByRole('option', { name, exact: true });
const remove = (filter: string) =>
    page.getByRole('button', { name: `Remove filter “${filter}”`, exact: true });

/** Shows the filters as the wine list does: a change comes back in their query. */
async function showFilters(initial: Partial<WineListQuery> = {}) {
    const onChange = vi.fn((changes: Partial<WineListQuery>) => {
        props.query = { ...props.query, ...changes };
    });
    const props = await show(WineFilters, { query: { ...query, ...initial }, onChange });
    return onChange;
}

beforeEach(() => {
    appPage.data = {
        ...appPage.data,
        references: {
            ...appPage.data.references,
            wineTypes: [{ id: 'still', name: 'Still' }],
            wineColors: [{ id: 'red', name: 'Red' }],
            countries: [{ id: 'france', name: 'France' }],
            origins: [{ id: 'fair', name: 'Wine fair' }],
            regions: [
                { id: 'loire', name: 'Loire', countryId: 'france', countryName: 'France' },
                { id: 'rioja-es', name: 'La Rioja', countryId: 'spain', countryName: 'Spain' },
                {
                    id: 'rioja-ar',
                    name: 'La Rioja',
                    countryId: 'argentina',
                    countryName: 'Argentina'
                }
            ]
        }
    };
});

describe('WineFilters', () => {
    it.for([
        ['Type', 'type', 'Still', 'still'],
        ['Color', 'color', 'Red', 'red'],
        ['Region', 'region', 'Loire', 'loire'],
        ['Country', 'country', 'France', 'france'],
        ['Origin', 'origin', 'Wine fair', 'fair']
    ] as const)('filters on "%s", until its chip is pressed', async ([label, key, name, id]) => {
        const onChange = await showFilters();

        await field(label).click();
        await option(name).click();
        expect(onChange).toHaveBeenLastCalledWith({ [key]: id });
        await expect.element(field(label)).toHaveValue(name);
        await remove(`${label}: ${name}`).click();

        expect(onChange).toHaveBeenLastCalledWith({ [key]: '' });
        await expect.element(field(label)).toHaveValue('');
        await expect.element(remove(`${label}: ${name}`)).not.toBeInTheDocument();
        await expect.element(page.getByRole('textbox', { name: 'Search' })).toHaveFocus();
    });

    it('tells apart two regions of the same name', async () => {
        const onChange = await showFilters();

        await field('Region').click();
        await expect.element(option('La Rioja (Spain)')).toBeVisible();
        await option('La Rioja (Argentina)').click();

        expect(onChange).toHaveBeenLastCalledWith({ region: 'rioja-ar' });
        await expect.element(remove('Region: La Rioja (Argentina)')).toBeVisible();
    });

    it('filters on a range of vintages, whose years go with it', async () => {
        const onChange = await showFilters();
        const from = page.getByRole('spinbutton', { name: 'From year' });
        await expect.element(from).not.toBeInTheDocument();

        await field('Vintage').click();
        await option('Vintage range').click();
        await expect.element(remove('Vintage: Vintage range')).toBeVisible();
        await from.fill('2010');
        await expect.element(remove('Vintage: 2010 – …')).toBeVisible();
        await page.getByRole('spinbutton', { name: 'To year' }).fill('2015');
        await remove('Vintage: 2010 – 2015').click();

        expect(onChange.mock.calls).toEqual([
            [{ vintage: 'range' }],
            [{ from: '2010' }],
            [{ to: '2015' }],
            [{ vintage: '', from: '', to: '' }]
        ]);
        await expect.element(from).not.toBeInTheDocument();
    });

    it('filters on the wines without a vintage', async () => {
        const onChange = await showFilters();

        await field('Vintage').click();
        await option('Without vintage').click();

        expect(onChange).toHaveBeenLastCalledWith({ vintage: 'no_vintage' });
        await expect.element(remove('Vintage: Without vintage')).toBeVisible();
        await expect
            .element(page.getByRole('spinbutton', { name: 'From year' }))
            .not.toBeInTheDocument();
    });

    it('filters on a number of bottles, asked for only when the choice needs one', async () => {
        const onChange = await showFilters();
        const number = page.getByRole('spinbutton', { name: 'At least this many bottles' });

        await field('Bottle count: All').click();
        await option('No bottles').click();
        await expect.element(remove('Bottle count: No bottles')).toBeVisible();
        await expect.element(page.getByRole('spinbutton')).not.toBeInTheDocument();
        await field('Bottle count: No bottles').click();
        await option('At least').click();
        await expect.element(number).toHaveValue(1);
        await number.fill('6');
        await remove('Bottle count: At least 6').click();

        expect(onChange.mock.calls).toEqual([
            [{ bottles: 'none' }],
            [{ bottles: 'at_least' }],
            [{ count: '6' }],
            [{ bottles: '', count: '1' }]
        ]);
    });

    it('clears every filter at once, and keeps the sort and the view', async () => {
        const onChange = await showFilters({
            search: 'clos',
            color: 'red',
            valuation: 'missing',
            sort: 'price',
            view: 'list'
        });

        await expect.element(remove('In the cellar without a price')).toBeVisible();
        await page.getByRole('button', { name: 'Clear all' }).click();

        expect(onChange).toHaveBeenCalledExactlyOnceWith(emptyWineFilters);
        const search = page.getByRole('textbox', { name: 'Search' });
        await expect.element(search).toHaveValue('');
        await expect.element(search).toHaveFocus();
        await expect.element(page.getByRole('button', { name: /^Remove filter/ })).toHaveLength(0);
    });

    it('unfolds on a phone, where the folded filters are still counted', async () => {
        await page.viewport(390, 844);
        await showFilters({ color: 'red', bottles: 'none' });
        const toggle = page.getByRole('button', { name: 'Filters (2)' });

        await expect.element(toggle).toHaveAttribute('aria-expanded', 'false');
        await expect.element(field('Color')).not.toBeInTheDocument();
        await toggle.click();

        await expect.element(toggle).toHaveAttribute('aria-expanded', 'true');
        await expect.element(field('Color')).toBeVisible();
    });
});
