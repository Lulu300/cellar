import type { ComponentProps } from 'svelte';
import { beforeEach, describe, expect, it } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { CELLAR } from '#lib/shared/dependencies.js';
import { show, toast } from '../../test/browser/render.svelte';
import { actionSuccess, answerRequests } from '../../test/browser/requests';
import { navigation, page as appPage } from '../../test/browser/sveltekit.svelte';
import ToDrinkPage from './+page.svelte';

type PageData = ComponentProps<typeof ToDrinkPage>['data'];
type Bottle = PageData['bottles'][number];

const colors = { Red: '#7b1e2b', White: '#f3e5ab' };
const bottle = (
    id: string,
    name: string,
    rank: Bottle['rank'],
    color: keyof typeof colors = 'Red',
    fields: object = {}
) =>
    ({
        id,
        definitionId: name,
        formatId: 'standard',
        format: '75 cl',
        originId: null,
        vintage: 2015,
        optimum: null,
        drinkFrom: null,
        drinkBefore: null,
        purchasePrice: null,
        purchaseDate: null,
        currentValue: null,
        currentValueDate: null,
        storageCaseId: null,
        storageCase: null,
        notes: null,
        barcode: null,
        availability: 'available',
        consumedDate: null,
        rank,
        definition: {
            id: name,
            name,
            producer: null,
            colorId: color,
            color,
            colorHex: colors[color]
        },
        ...fields
    }) as unknown as Bottle;

const cellar = [
    bottle('clos-1', 'Clos', 'late'),
    bottle('clos-2', 'Clos', 'late'),
    bottle('barolo', 'Barolo', 'this_year', 'Red', { vintage: null }),
    bottle('chablis', 'Chablis', 'ready', 'White')
];

const rows = page.getByRole('row').filter({ has: page.getByRole('link') });
const row = (name: string) => rows.filter({ hasText: name });
const chip = (name: string | RegExp) => page.getByRole('button', { name });
const selectAll = page.getByRole('checkbox', { name: 'Select all' });
const count = page.getByRole('status');
const review = page.getByText('Review selection and plan a meal');
const search = page.getByRole('textbox', { name: 'Search' });

/** The wines of the rows, in their order. */
const wines = () =>
    rows
        .getByRole('link')
        .elements()
        .map((link) => link.textContent.trim());
const query = () => appPage.url.search;

function showPage(address = '', bottles = cellar) {
    appPage.url = new URL(`/to-drink${address}`, location.href);
    return show(ToDrinkPage, {
        params: {},
        data: { ...appPage.data, bottles } as unknown as PageData,
        form: undefined
    });
}

// The page reads its filters from the address, as it changes it.
beforeEach(() => {
    navigation.goto.mockImplementation(async (...args: unknown[]) => {
        appPage.url = new URL(args[0] as URL);
    });
});

describe('the filters of the bottles to drink', () => {
    it('show one rank or one colour, and every bottle once pressed again', async () => {
        await showPage('?page=2');

        await chip('2 late').click();
        await expect.poll(wines).toEqual(['Clos', 'Clos']);
        await expect.element(chip('2 late')).toHaveAttribute('aria-pressed', 'true');
        expect(query()).toBe('?rank=late');
        await chip('2 late').click();
        await expect.poll(wines).toHaveLength(4);
        await chip('White 1').click();
        await expect.poll(wines).toEqual(['Chablis']);
        await expect.element(page.getByText('1 bottle (1 wine)')).toBeVisible();
        expect(query()).toBe('?color=White');
        await chip('White 1').click();

        await expect.poll(wines).toHaveLength(4);
        expect(query()).toBe('');
    });

    it('find a wine by its name', async () => {
        await showPage('?rank=late&page=2');

        await search.fill('barolo');
        await expect
            .element(page.getByRole('cell', { name: 'No bottles found with current filters' }))
            .toBeVisible();
        expect(query()).toBe('?rank=late&search=barolo');
        await chip('0 late').click();

        await expect.poll(wines).toEqual(['Barolo']);
    });

    it('come back from the address, with the view and the sort', async () => {
        await showPage('?search=clos&rank=late&view=wine&sort=vintage&dir=asc', [
            ...cellar,
            bottle('jeune', 'Clos Jeune', 'ready'),
            bottle('cote', 'Cote', 'late')
        ]);

        await expect.element(search).toHaveValue('clos');
        await expect
            .element(page.getByRole('radio', { name: 'By wine and vintage' }))
            .toBeChecked();
        await expect
            .element(page.getByRole('cell', { name: 'Vintage' }))
            .toHaveAttribute('aria-sort', 'ascending');
        await expect.poll(wines).toEqual(['Clos']);
    });
});

describe('the views of the bottles to drink', () => {
    it('sort the bottles, and the wines, from the first page', async () => {
        await showPage('?page=2');

        await page.getByRole('button', { name: 'Wine', exact: true }).click();
        await expect.poll(wines).toEqual(['Barolo', 'Chablis', 'Clos', 'Clos']);
        expect(query()).toBe('?sort=definition&dir=asc');
        await page.getByRole('radio', { name: 'By wine and vintage' }).click();
        await expect.poll(wines).toEqual(['Barolo', 'Chablis', 'Clos']);
        await page.getByRole('button', { name: 'Wine', exact: true }).click();

        await expect.poll(wines).toEqual(['Clos', 'Chablis', 'Barolo']);
        expect(query()).toBe('?sort=definition&dir=desc&view=wine');
    });

    it.for(['bottle', 'wine'])('tick the bottles of one page together, by %s', async (view) => {
        const many = Array.from({ length: 30 }, (_, i) => bottle(`b${i}`, `Wine ${i}`, 'ready'));
        await showPage(`?perPage=25&view=${view}`, many);

        await selectAll.click();
        await expect.element(count).toMatchTextContent('25 bottles selected');
        await page.getByRole('button', { name: 'Next' }).click();
        await expect.poll(wines).toHaveLength(5);
        await expect.element(count).toMatchTextContent('25 on other pages');
        await selectAll.click();

        await expect.element(count).toMatchTextContent('30 bottles selected');
        expect(query()).toBe(`?perPage=25&view=${view}&page=2`);
    });

    it('tick the bottles of a wine together, in part when one of them is', async () => {
        await showPage();
        await row('Clos').first().getByRole('checkbox').click();
        await page.getByRole('radio', { name: 'By wine and vintage' }).click();
        const box = page.getByRole('checkbox', { name: 'Select the 2 bottles' });

        await expect.element(box).toHaveAttribute('aria-checked', 'mixed');
        await box.click();
        await expect.element(count).toMatchTextContent('2 bottles selected');
        await box.click();
        await expect.element(count).toMatchTextContent('0 bottles selected');
        await selectAll.click();
        await expect.element(count).toMatchTextContent('4 bottles selected');
        await selectAll.click();

        await expect.element(count).toMatchTextContent('0 bottles selected');
    });
});

describe('the bottles chosen to drink', () => {
    it.for([
        ['Drinking window', 'Drinking window', /^This month/, () => []],
        [
            'Move to…',
            'Change location (2 bottles selected)',
            'Confirm',
            () => [Response.json([]), Response.json([]), Response.json({})]
        ],
        ['Change bottle availability', 'Change the status of 2 bottles', 'Confirm', () => []]
    ] as const)('change with "%s", then the list reloads', async ([action, title, send, loads]) => {
        await showPage();
        const sent = answerRequests(...loads(), Response.json({ bottles: [] }));

        await row('Barolo').getByRole('checkbox').click();
        await row('Chablis').getByRole('checkbox').click();
        await page.getByRole('button', { name: action }).click();
        const dialog = page.getByRole('dialog', { name: title });
        await expect.element(dialog.getByRole('listitem')).toHaveLength(2);
        await dialog.getByRole('button', { name: send }).click();

        await expect.element(dialog).not.toBeInTheDocument();
        await expect.element(count).toMatchTextContent('0 bottles selected');
        expect(navigation.invalidate).toHaveBeenCalledExactlyOnceWith(CELLAR);
        expect(sent.at(-1)?.body).toMatchObject({ ids: ['barolo', 'chablis'] });
    });

    it('are reviewed, and those hidden by a filter can go together', async () => {
        await showPage();
        await selectAll.click();
        await chip('White 1').click();
        await expect.element(count).toMatchTextContent('3 hidden by filters');

        await review.click();
        await expect
            .element(page.getByRole('listitem').filter({ hasText: 'Clos' }))
            .toHaveLength(2);
        await page.getByRole('button', { name: 'Remove bottles hidden by filters' }).click();

        await expect.element(count).toMatchTextContent('1 bottle selected');
        await expect.element(row('Chablis').getByRole('checkbox')).toBeChecked();
        await expect
            .element(page.getByRole('group').filter({ has: review }))
            .toHaveAttribute('open');
    });

    it('leave the review one by one, the focus on the next, then back in the list', async () => {
        await showPage('', [cellar[2], cellar[3]]);
        await selectAll.click();
        await review.click();
        const remove = (name: string) =>
            page.getByRole('button', { name: new RegExp(`^Remove from selection · ${name}`) });

        await remove('Barolo').click();
        await expect.element(remove('Chablis')).toHaveFocus();
        await userEvent.keyboard('{Enter}');

        await expect.element(review).not.toBeInTheDocument();
        await expect.element(selectAll).toHaveFocus();
        await expect.element(selectAll).not.toBeChecked();
    });

    it('can be edited one by one from their menu', async () => {
        await showPage();
        const sent = answerRequests(
            Response.json([]),
            Response.json([]),
            Response.json({}),
            Response.json([]),
            actionSuccess({ bottles: [{ id: 'barolo', definitionId: 'Barolo' }] })
        );

        await page.getByRole('button', { name: 'Actions for Barolo' }).click();
        await page.getByRole('menuitem', { name: 'Edit wine bottle' }).click();
        const dialog = page.getByRole('dialog', { name: 'Edit wine bottle' });
        await dialog.getByRole('textbox', { name: 'Vintage (year)' }).fill('2016');
        await dialog.getByRole('button', { name: 'Update bottle' }).click();

        await expect.element(dialog).not.toBeInTheDocument();
        expect(navigation.invalidate).toHaveBeenCalledExactlyOnceWith(CELLAR);
        expect(Object.fromEntries(sent.at(-1)?.body as URLSearchParams)).toEqual({
            id: 'barolo',
            vintage: '2016'
        });
    });

    it('are no longer counted once they left the list', async () => {
        const props = await showPage();
        await row('Barolo').getByRole('checkbox').click();
        await row('Chablis').getByRole('checkbox').click();

        props.data = { ...props.data, bottles: cellar.filter(({ id }) => id !== 'barolo') };
        await expect.poll(wines).toHaveLength(3);

        await expect.element(count).toMatchTextContent('1 bottle selected');
        await review.click();
        await page.getByRole('button', { name: /^Remove from selection · Chablis/ }).click();

        await expect.element(selectAll).toHaveFocus();
    });

    it('stay ticked when the server cannot be reached', async () => {
        await showPage();
        answerRequests('lost');

        await row('Barolo').getByRole('checkbox').click();
        await page.getByRole('button', { name: 'Change bottle availability' }).click();
        const dialog = page.getByRole('dialog', { name: 'Change the status of 1 bottle' });
        await dialog.getByRole('button', { name: 'Confirm' }).click();
        await expect.element(toast(/server could not be reached/)).toBeVisible();
        await dialog.getByRole('button', { name: 'Cancel' }).click();

        await expect.element(row('Barolo').getByRole('checkbox')).toBeChecked();
        expect(navigation.invalidate).not.toHaveBeenCalled();
    });
});
