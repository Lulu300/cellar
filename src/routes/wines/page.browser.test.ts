import type { ComponentProps } from 'svelte';
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { page } from 'vitest/browser';
import { registerLoginDialog } from '#lib/components/layout/login-prompt.js';
import { CELLAR, WISHLIST } from '#lib/shared/dependencies.js';
import { show, toast } from '../../test/browser/render.svelte';
import { actionSuccess, answerRequests, apiRefusal } from '../../test/browser/requests';
import { navigation, page as appPage } from '../../test/browser/sveltekit.svelte';
import WinesPage from './+page.svelte';

type PageData = ComponentProps<typeof WinesPage>['data'];
type Wine = PageData['wines'][number];

const wine = (name: string, count: number, fields: object = {}) =>
    ({
        definition: {
            id: name.toLowerCase(),
            name,
            producerId: null,
            producer: null,
            appellationId: 'chinon',
            appellationName: 'Chinon',
            regionId: 'loire',
            region: 'Loire',
            countryId: 'france',
            country: 'France',
            classificationId: null,
            classification: null,
            typeId: 'still',
            type: 'Still',
            colorId: 'red',
            color: 'Red',
            colorHex: '#7b1e2b',
            description: null,
            imageUrl: null,
            rating: null,
            ...fields
        },
        bottles: Array.from({ length: count }, () => ({
            availability: 'available',
            vintage: 2015,
            purchasePrice: null,
            currentValue: null,
            originId: null
        }))
    }) as unknown as Wine;

const cellar = [
    wine('Clos', 1, { rating: 3, imageUrl: '/uploads/wines/clos.jpg' }),
    wine('Barolo', 2, { rating: 5 }),
    wine('Rioja', 3, { rating: 4 })
];

const noWarning = { total: 0, counts: [], bottles: [] };
const button = (name: string) => page.getByRole('button', { name, exact: true });
const names = () =>
    page
        .getByRole('link')
        .elements()
        .filter((link) => /^\/wines\//.test(link.getAttribute('href') ?? ''))
        .map((link) => link.textContent.trim());
const query = () => appPage.url.search;

function showPage(wines: Wine[], address = '') {
    appPage.url = new URL(`/wines${address}`, location.href);
    const data = { ...appPage.data, wines, toDrink: noWarning } as unknown as PageData;
    return show(WinesPage, { params: {}, data, form: undefined });
}

/** The answers that the form of a new bottle of a wine asks for. */
const bottleLoads = () => [
    Response.json([]),
    Response.json([]),
    Response.json({}),
    Response.json({ definitionId: 'clos', totalBottles: 0, locations: [] }),
    Response.json([
        { id: 'clos', name: 'Clos', producer: null, color: 'Red', appellationName: 'Chinon' }
    ]),
    apiRefusal(409, 'barcode_generation_off')
];
const chosenWine = page.getByRole('dialog').getByRole('combobox', { name: 'Wine *' });

beforeEach(() => {
    navigation.goto.mockImplementation(async (...args: unknown[]) => {
        appPage.url = new URL(args[0] as URL);
    });
});

describe('an empty cellar', () => {
    it('starts with a wine, then its first bottle', async () => {
        const props = await showPage([]);
        const wineSaved = actionSuccess({ definition: { id: 'clos', imageId: null } });
        answerRequests(
            Response.json([
                {
                    id: 'chinon',
                    name: 'Chinon',
                    regionId: 'loire',
                    regionName: 'Loire',
                    countryId: 'france',
                    countryName: 'France'
                }
            ]),
            wineSaved,
            ...bottleLoads()
        );
        appPage.data = {
            ...appPage.data,
            references: {
                ...appPage.data.references,
                wineTypes: [{ id: 'still', name: 'Still' }],
                wineColors: [{ id: 'red', name: 'Red' }]
            }
        };
        navigation.invalidate.mockImplementationOnce(async () => {
            props.data = { ...props.data, wines: [wine('Clos', 0)] };
        });

        await expect
            .element(page.getByRole('link', { name: 'Import a cellar or restore a backup' }))
            .toHaveAttribute('href', '/admin/backups');
        await button('Add my first wine and its bottles').click();
        const dialog = page.getByRole('dialog', { name: 'Add wine' });
        await dialog.getByRole('textbox', { name: 'Wine name *' }).fill('Clos');
        for (const [name, choice] of [
            ['Type *', 'Still'],
            ['Color *', 'Red'],
            ['Appellation *', 'Chinon']
        ]) {
            await dialog.getByRole('combobox', { name }).click();
            await page.getByRole('option', { name: choice }).click();
        }
        await dialog.getByRole('button', { name: 'Save & add bottle' }).click();

        await expect.element(page.getByRole('dialog', { name: 'Add wine bottle' })).toBeVisible();
        await expect.element(chosenWine).toHaveValue('Clos');
        expect(navigation.invalidate).toHaveBeenCalledExactlyOnceWith(CELLAR);
    });

    it.for([
        ['Add wine', 1],
        ['Add my first wine and its bottles', 0]
    ] as const)('asks a visitor to log in, then goes on with "%s"', async ([action, saveAlone]) => {
        const askToLogIn = vi.fn<(then?: () => void) => void>();
        onTestFinished(registerLoginDialog(askToLogIn));
        appPage.data = { ...appPage.data, authenticated: false };
        await showPage([]);

        await expect
            .element(page.getByRole('link', { name: 'Import a cellar or restore a backup' }))
            .not.toBeInTheDocument();
        await button(action).click();
        expect(askToLogIn).toHaveBeenCalledOnce();
        await expect.element(page.getByRole('dialog')).not.toBeInTheDocument();
        answerRequests(Response.json([]));
        askToLogIn.mock.lastCall?.[0]?.();

        const dialog = page.getByRole('dialog', { name: 'Add wine' });
        await expect
            .element(dialog.getByRole('button', { name: 'Save & add bottle' }))
            .toBeVisible();
        // The first wine of a cellar goes with its bottles.
        expect(dialog.getByRole('button', { name: 'Save wine' }).elements()).toHaveLength(
            saveAlone
        );
    });
});

describe('the list of the wines', () => {
    it('sorts on the field chosen, both ways, from the first page', async () => {
        await showPage(cellar, '?page=2');
        await expect.poll(names).toEqual(['Barolo', 'Clos', 'Rioja']);

        await page.getByRole('combobox', { name: 'Sort by: Name' }).click();
        await page.getByRole('option', { name: 'Rating' }).click();
        await expect.poll(names).toEqual(['Clos', 'Rioja', 'Barolo']);
        expect(query()).toBe('?sort=rating');
        await button('Ascending order').click();
        await expect.poll(names).toEqual(['Barolo', 'Rioja', 'Clos']);
        expect(query()).toBe('?sort=rating&dir=desc');
        await page.getByRole('combobox', { name: 'Sort by: Rating' }).click();
        await page.getByRole('option', { name: 'Bottle count' }).click();
        await expect.poll(names).toEqual(['Rioja', 'Barolo', 'Clos']);
        await button('Descending order').click();

        await expect.poll(names).toEqual(['Clos', 'Barolo', 'Rioja']);
        expect(query()).toBe('?sort=bottles');
    });

    it('counts and shows what the filters leave, or says that nothing is left', async () => {
        await showPage(cellar);

        await page.getByRole('combobox', { name: 'Bottle count: All' }).click();
        await page.getByRole('option', { name: 'At least' }).click();
        const number = page.getByRole('spinbutton', { name: 'At least this many bottles' });
        await number.fill('2');
        await expect.poll(names).toEqual(['Barolo', 'Rioja']);
        await expect.element(page.getByText('2 wines (5 bottles in all)')).toBeVisible();
        expect(query()).toBe('?bottles=at_least&count=2');
        await number.fill('9');
        await expect
            .element(page.getByText('No wines found matching your criteria.'))
            .toBeVisible();
        await button('Clear all').click();

        await expect.poll(names).toHaveLength(3);
        expect(query()).toBe('');
    });

    it('hides the images, and shows them again', async () => {
        await showPage(cellar);
        const images = page.getByRole('switch', { name: 'Show images' });
        const photo = page.getByRole('img', { name: 'Clos' });

        await expect.element(photo).toHaveAttribute('src', '/uploads/thumbs/clos.jpg');
        await images.click();
        await expect.element(photo).not.toBeInTheDocument();
        await images.click();

        await expect.element(photo).toBeInTheDocument();
    });

    it('loads no image once they are turned off', async () => {
        localStorage.setItem('wine-cellar-show-images', 'false');
        dispatchEvent(new StorageEvent('storage'));

        await showPage(cellar);

        await expect.element(page.getByRole('switch', { name: 'Show images' })).not.toBeChecked();
        await expect.element(page.getByRole('img', { name: 'Clos' })).not.toBeInTheDocument();
    });

    it('links to the bottles out of the cellar', async () => {
        appPage.data = { ...appPage.data, outOfCellarCount: 4 };
        await showPage(cellar);

        await expect
            .element(page.getByRole('link', { name: '4 out of cellar' }))
            .toHaveAttribute('href', '/out-of-cellar');
    });

    it.for(['cards', 'list'])('adds a bottle of a wine of the %s', async (view) => {
        await showPage([cellar[0]], `?view=${view}`);
        answerRequests(...bottleLoads());

        await button('Add bottle of this wine').click();

        await expect.element(page.getByRole('dialog', { name: 'Add wine bottle' })).toBeVisible();
        await expect.element(chosenWine).toHaveValue('Clos');
    });

    it('adds a bottle of any wine from the top of the page', async () => {
        await showPage(cellar);
        const [cases, containers, occupancy, , names, barcode] = bottleLoads();
        answerRequests(cases, containers, occupancy, names, barcode);

        await button('Add bottle').click();

        await expect.element(page.getByRole('dialog', { name: 'Add wine bottle' })).toBeVisible();
        await expect.element(chosenWine).toHaveValue('');
    });

    it('shows the bottles without a price, when it looks for them', async () => {
        const [priced, unpriced] = ['PRICED', 'UNPRICED'].map((barcode, i) => ({
            ...cellar[0].bottles[0],
            id: barcode,
            barcode,
            purchasePrice: i === 0 ? 10 : null
        }));
        const clos = { ...cellar[0], bottles: [priced, unpriced] } as unknown as Wine;
        navigation.preloadData.mockResolvedValueOnce({
            type: 'loaded',
            status: 200,
            data: { wineDefinition: clos.definition, bottles: [priced, unpriced], photos: [] }
        });
        await showPage([clos], '?valuation=missing');

        await expect.element(page.getByText('1 match out of 2')).toHaveLength(2);
        await button('2 bottles').click();

        const dialog = page.getByRole('dialog', { name: 'Clos' });
        await expect.element(dialog.getByText('UNPRICED', { exact: true })).toBeVisible();
        await expect.element(dialog.getByText('PRICED', { exact: true })).not.toBeInTheDocument();
    });

    it('empties the barcode search, results included, once the bottles of a wine are closed', async () => {
        const bottles = ['CEL-1', 'CEL-2'].map((barcode) => ({
            ...cellar[0].bottles[0],
            id: barcode,
            barcode
        }));
        const clos = { ...cellar[0], bottles } as unknown as Wine;
        navigation.preloadData.mockResolvedValueOnce({
            type: 'loaded',
            status: 200,
            data: { wineDefinition: clos.definition, bottles, photos: [] }
        });
        await showPage([clos]);
        const field = page.getByRole('textbox', { name: 'Barcode search' });
        const result = page.getByRole('button', { name: /^CEL-1/ });

        await field.fill('CEL');
        await button('Search').click();
        await expect.element(result).toBeVisible();
        await button('2 bottles').click();
        await page
            .getByRole('dialog', { name: 'Clos' })
            .getByRole('button', { name: 'Close' })
            .click();

        await expect.element(field).toHaveValue('');
        await expect.element(result).not.toBeInTheDocument();
    });

    it('never shows the bottles of a wine closed before they came', async () => {
        const loaded = ({ definition, bottles }: Wine, barcode: string) => ({
            type: 'loaded',
            status: 200,
            data: {
                wineDefinition: definition,
                bottles: [{ ...bottles[0], id: barcode, barcode }],
                photos: []
            }
        });
        const late = Promise.withResolvers<ReturnType<typeof loaded>>();
        navigation.preloadData.mockReturnValueOnce(late.promise);
        navigation.preloadData.mockResolvedValueOnce(loaded(cellar[1], 'CURRENT'));
        await showPage(cellar);

        await button('1 bottle').click();
        await page
            .getByRole('dialog', { name: 'Clos' })
            .getByRole('button', { name: 'Close' })
            .click();
        await button('2 bottles').click();
        const code = page.getByRole('dialog', { name: 'Barolo' }).getByText('CURRENT');
        await expect.element(code).toBeVisible();
        late.resolve(loaded(cellar[0], 'LATE'));
        await new Promise(requestAnimationFrame);

        await expect.element(code).toBeVisible();
    });

    it.for(['cards', 'list'])(
        'says that the bottles of a wine of the %s could not be loaded',
        async (view) => {
            navigation.preloadData.mockResolvedValueOnce({ type: 'error', status: 500, data: {} });
            await showPage(cellar, `?view=${view}`);

            await button('1 bottle').click();

            await expect
                .element(page.getByRole('dialog', { name: 'Clos' }).getByRole('alert'))
                .toHaveTextContent('The bottles could not be loaded. Please try again.');
        }
    );

    it.for([
        ['cards', 'Edit wine', 'Update wine'],
        ['cards', 'Duplicate wine', 'Duplicate wine'],
        ['list', 'Edit wine', 'Update wine'],
        ['list', 'Duplicate wine', 'Duplicate wine']
    ])('opens, from the %s, "%s" with the wine as it now is', async ([view, item, send]) => {
        navigation.preloadData.mockResolvedValueOnce({
            type: 'loaded',
            status: 200,
            data: {
                wineDefinition: {
                    ...cellar[0].definition,
                    name: 'Clos renamed',
                    grapeVarieties: []
                },
                bottles: [],
                photos: []
            }
        });
        await showPage([cellar[0]], `?view=${view}`);
        answerRequests(Response.json([]));

        if (view === 'list') {
            await button('More actions').click();
            await page.getByRole('menuitem', { name: item }).click();
        } else await button(item).click();

        const dialog = page.getByRole('dialog', { name: item });
        await expect
            .element(dialog.getByRole('textbox', { name: 'Wine name *' }))
            .toHaveValue('Clos renamed');
        await expect.element(dialog.getByRole('button', { name: send })).toBeVisible();
    });

    it('puts a wine on the wishlist, or takes it off, from its menu on a phone', async () => {
        await page.viewport(390, 844);
        await showPage([cellar[0]], '?view=list');
        const sent = answerRequests(Response.json({}), Response.json({}));

        await button('More actions').click();
        await page.getByRole('menuitem', { name: 'Add to the wishlist' }).click();
        await expect.element(toast('Added to the wishlist')).toBeVisible();
        appPage.data = { ...appPage.data, wishedWines: { clos: 'wish' } };
        await button('More actions').click();
        await page.getByRole('menuitem', { name: 'Remove from the wishlist' }).click();

        await expect.element(toast('Removed from the wishlist')).toBeVisible();
        expect(sent).toEqual([
            { method: 'POST', url: '/api/wishes', body: { definitionId: 'clos' } },
            { method: 'DELETE', url: '/api/wishes/wish', body: undefined }
        ]);
        expect(navigation.invalidate.mock.calls).toEqual([[WISHLIST], [WISHLIST]]);
    });
});
