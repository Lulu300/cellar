import type { ComponentProps } from 'svelte';
import { describe, expect, it } from 'vitest';
import { page } from 'vitest/browser';
import { show } from '../../test/browser/render.svelte';
import StatisticsPage from './+page.svelte';

type Stats = ComponentProps<typeof StatisticsPage>['data']['statsData'];

const bar = (name: string) => page.getByRole('button', { name });
const year = new Date().getFullYear();

const values = {
    totalPurchaseValue: 1200.5,
    totalCurrentValue: 800,
    totalHybridValue: 1500.25,
    avgPurchasePrice: 20.5,
    avgCurrentValue: null,
    currentValueCount: 1,
    purchasePriceOnlyCount: 3,
    unpricedCount: 2
};
const none = {
    valueStats: values,
    totalStats: { totalBottles: 6, totalDefinitions: 4 },
    bottlesByAvailability: [],
    winesByType: [],
    winesByColor: [],
    winesByCountry: [],
    winesByRegion: [],
    winesByVintage: [],
    winesByDecade: [],
    topProducers: []
};

const showPage = (stats: object = {}) => {
    const data = { statsData: { ...none, ...stats } as unknown as Stats };
    return show(StatisticsPage, { data, params: {}, form: null } as unknown as ComponentProps<
        typeof StatisticsPage
    >);
};

/** The colours of the slices of each pie, which only the eye sees. */
const pies = () =>
    [...document.querySelectorAll('svg[viewBox="0 0 200 200"]')].map((pie) =>
        [...pie.children].map((slice) => [slice.tagName, slice.getAttribute('fill')])
    );
const lineOf = (label: string) =>
    page.getByText(label, { exact: true }).element().parentElement!.textContent.trim();

describe('the statistics page', () => {
    it('gives the value of the cellar, and leads to the bottles without a price', async () => {
        await showPage({
            bottlesByAvailability: [
                { availability: 'available', count: 6 },
                { availability: 'consumed', count: 1 }
            ]
        });

        expect(lineOf('Total purchase value')).toMatch(/€1,200\.50$/);
        expect(lineOf('Total current value')).toMatch(/€800\.00$/);
        expect(lineOf('Hybrid value*')).toMatch(/€1,500\.25$/);
        expect(lineOf('Avg purchase price')).toMatch(/€20\.50$/);
        expect(lineOf('Avg current value')).toMatch(/N\/A$/);
        expect(lineOf('Available')).toMatch(/6 bottles$/);
        expect(lineOf('Consumed')).toMatch(/1 bottle$/);
        await expect
            .element(page.getByRole('link', { name: '2 bottles without a price' }))
            .toHaveAttribute('href', '/wines?valuation=missing');
    });

    it('links to nothing when every bottle has a price', async () => {
        await showPage({ valueStats: { ...values, unpricedCount: 0 } });

        await expect.element(page.getByText('0 bottles without a price')).toBeVisible();
        await expect.element(page.getByRole('link')).not.toBeInTheDocument();
    });

    it('says what it has no data for', async () => {
        await showPage();

        expect(page.getByText('No data available').elements()).toHaveLength(3);
        for (const kind of ['producer', 'decade', 'vintage']) {
            await expect.element(page.getByText(`No ${kind} data available`)).toBeVisible();
        }
        await expect.element(page.getByText('Top 10 wine regions')).not.toBeInTheDocument();
    });

    it('draws a slice for each type, colour and decade, a whole pie for one alone', async () => {
        await showPage({
            winesByType: [{ type: 'Still', count: 6 }],
            winesByColor: [
                { color: 'Red', hex: '#7b1e2b', count: 4 },
                { color: 'White', hex: '#ead98b', count: 2 }
            ],
            winesByDecade: [
                { decade: 2010, count: 5 },
                { decade: 2020, count: 1 }
            ]
        });

        const [types, colors, decades] = pies();
        expect(types).toEqual([['circle', expect.any(String)]]);
        expect(colors).toEqual([
            ['path', '#7b1e2b'],
            ['path', '#ead98b']
        ]);
        expect(new Set(decades.map(([, fill]) => fill)).size).toBe(2);
        expect(lineOf('Still')).toMatch(/\(6\)$/);
        expect(lineOf('White')).toMatch(/\(2\)$/);
        expect(lineOf('2020s')).toMatch(/\(1\)$/);
    });

    it('gives the count of the bar chosen, with a link to the producer', async () => {
        await showPage({
            winesByCountry: [{ country: 'France', count: 5 }],
            topProducers: [
                { producerId: 'mas', producer: 'Mas du Test', count: 4 },
                { producerId: 'clos', producer: 'Clos du Test', count: 1 }
            ]
        });
        const link = (name: string) => page.getByRole('link', { name });

        await expect.element(bar('France: 5 bottles')).toHaveAttribute('aria-pressed', 'true');
        await expect.element(link('Mas du Test')).toHaveAttribute('href', '/producers/mas');
        await bar('Clos du Test: 1 bottle').click();

        await expect.element(link('Clos du Test')).toHaveAttribute('href', '/producers/clos');
        await expect.element(link('Mas du Test')).not.toBeInTheDocument();
        await expect
            .element(bar('Mas du Test: 4 bottles'))
            .toHaveAttribute('aria-pressed', 'false');
    });

    it('keeps the vintages of the last ten years, and tells two regions of one name apart', async () => {
        await showPage({
            // From eleven years ago to this year
            winesByVintage: Array.from({ length: 12 }, (_, index) => ({
                vintage: year - 11 + index,
                count: 2
            })),
            winesByRegion: [
                { id: 'us', region: 'Central Valley', country: 'United States', count: 2 },
                { id: 'chile', region: 'Central Valley', country: 'Chile', count: 1 },
                { id: 'rioja', region: 'Rioja', country: 'Spain', count: 1 }
            ]
        });

        const vintages = page.getByRole('button', { name: /^\d{4}: 2 bottles$/ });
        await expect.element(bar(`${year}: 2 bottles`)).toBeVisible();
        expect(vintages.elements()).toHaveLength(10);
        await expect.element(bar(`${year - 9}: 2 bottles`)).toBeVisible();
        await expect.element(bar('Central Valley (Chile): 1 bottle')).toBeVisible();
        await expect.element(bar('Rioja: 1 bottle')).toBeVisible();
    });
});
