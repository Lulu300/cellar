import type { ComponentProps } from 'svelte';
import { describe, expect, it } from 'vitest';
import { page } from 'vitest/browser';
import { ADMIN_DATA, CELLAR } from '#lib/shared/dependencies.js';
import { show, toast } from '../../../../test/browser/render.svelte';
import { answerRequests, apiRefusal } from '../../../../test/browser/requests';
import { navigation, page as appPage } from '../../../../test/browser/sveltekit.svelte';
import WinesPage from './+page.svelte';

type PageData = ComponentProps<typeof WinesPage>['data'];
type Wine = PageData['items'][number];

const chinon: Wine = {
    id: 'chinon',
    name: 'Clos du Test',
    producer: 'Domaine du Test',
    appellationId: 'chinon',
    appellationName: 'Chinon',
    regionId: 'loire',
    regionName: 'Loire',
    countryId: 'france',
    countryName: 'France',
    typeId: 'still',
    typeName: 'Still',
    colorId: 'red',
    colorName: 'Red',
    classificationName: null
};
const barolo: Wine = {
    ...chinon,
    id: 'barolo',
    name: 'Barolo du Test',
    producer: null,
    appellationId: 'barolo',
    appellationName: 'Barolo',
    regionId: 'piedmont',
    regionName: 'Piedmont',
    countryId: 'italy',
    countryName: 'Italy'
};
const asti: Wine = {
    ...barolo,
    id: 'asti',
    name: 'Asti du Test',
    appellationId: 'asti',
    appellationName: 'Asti',
    typeId: 'sparkling',
    typeName: 'Sparkling',
    colorId: 'white',
    colorName: 'White'
};

const showWines = (items = [chinon, barolo, asti]) =>
    show(WinesPage, {
        params: {},
        data: {
            ...appPage.data,
            items,
            appellations: [
                { id: 'chinon', name: 'Chinon', regionId: 'loire' },
                { id: 'barolo', name: 'Barolo', regionId: 'piedmont' },
                { id: 'asti', name: 'Asti', regionId: 'piedmont' }
            ],
            references: {
                ...appPage.data.references,
                wineColors: [
                    { id: 'red', name: 'Red' },
                    { id: 'white', name: 'White' }
                ],
                wineTypes: [
                    { id: 'still', name: 'Still' },
                    { id: 'sparkling', name: 'Sparkling' }
                ],
                countries: [
                    { id: 'france', name: 'France' },
                    { id: 'italy', name: 'Italy' }
                ],
                regions: [
                    { id: 'loire', name: 'Loire', countryId: 'france', countryName: 'France' },
                    { id: 'piedmont', name: 'Piedmont', countryId: 'italy', countryName: 'Italy' }
                ]
            }
        } as PageData,
        form: undefined
    });

const row = (name: string) => page.getByRole('listitem').filter({ hasText: name });
const removeChinon = row('Clos du Test').getByRole('button', { name: 'Delete' });
const question = page.getByRole('dialog', { name: 'Confirm' });
const filter = (name: string) => page.getByRole('combobox', { name });
const deleted = () => new Response(null, { status: 204 });
const inUse = () => apiRefusal(409, 'in_use', { bottleCount: 2 });

async function choose(name: string, option: string) {
    await filter(name).click();
    await page.getByRole('option', { name: option }).click();
}

/** What a filter offers, without choosing. */
async function offered(name: string) {
    await filter(name).click();
    await expect.element(page.getByRole('listbox')).toBeVisible();
    const options = page.getByRole('option').elements();
    const labels = options.map((option) => option.textContent.trim());
    await page.getByRole('option', { name }).click();
    return labels;
}

describe('the deletion of a wine', () => {
    it('asks first, then deletes the wine', async () => {
        await showWines();
        const sent = answerRequests(deleted());

        await removeChinon.click();
        await expect
            .element(question)
            .toMatchTextContent('delete the wine "Domaine du Test - Clos du Test"');
        expect(sent).toEqual([]);
        await question.getByRole('button', { name: 'Delete' }).click();

        await expect.element(toast('Wine deleted successfully')).toBeVisible();
        expect(sent).toMatchObject([
            { method: 'DELETE', url: '/api/admin/wine-definitions/chinon' }
        ]);
        expect(navigation.invalidate.mock.calls).toEqual([[ADMIN_DATA], [CELLAR]]);
    });

    it('asks again before it deletes the bottles of the wine too', async () => {
        await showWines();
        const sent = answerRequests(inUse(), deleted());

        await removeChinon.click();
        await question.getByRole('button', { name: 'Delete' }).click();
        await expect.element(question).toMatchTextContent('This wine has 2 bottles.');
        expect(sent).toHaveLength(1);
        await question.getByRole('button', { name: 'Delete all' }).click();

        await expect.element(toast('Wine and 2 bottles deleted')).toBeVisible();
        expect(sent.map(({ method, url }) => `${method} ${url}`)).toEqual([
            'DELETE /api/admin/wine-definitions/chinon',
            'DELETE /api/admin/wine-definitions/chinon?cascade=true'
        ]);
    });

    it.each(['Delete', 'Delete all'])(
        'deletes nothing more once "%s" is declined',
        async (declined) => {
            await showWines();
            const sent = declined === 'Delete' ? answerRequests() : answerRequests(inUse());

            await removeChinon.click();
            if (declined === 'Delete all') {
                await question.getByRole('button', { name: 'Delete' }).click();
            }
            await expect
                .element(question.getByRole('button', { name: declined }))
                .toBeInTheDocument();
            await question.getByRole('button', { name: 'Cancel' }).click();

            await expect.element(question).not.toBeInTheDocument();
            await expect.element(removeChinon).toBeEnabled();
            // The question said why: nothing stays under the wine.
            await expect.element(page.getByText(/still in use/)).not.toBeInTheDocument();
            expect(sent).toHaveLength(declined === 'Delete' ? 0 : 1);
            expect(navigation.invalidate).not.toHaveBeenCalled();
        }
    );

    it('says that it failed, with or without the bottles, and deletes again', async () => {
        await showWines();
        answerRequests('lost', inUse(), apiRefusal(500, 'internal_error'), deleted());
        const confirmDeletion = async () => {
            await removeChinon.click();
            await question.getByRole('button', { name: 'Delete' }).click();
        };

        await confirmDeletion();
        await expect.element(toast(/server could not be reached/)).toBeVisible();
        await confirmDeletion();
        await question.getByRole('button', { name: 'Delete all' }).click();
        await expect.element(toast(/Something went wrong/)).toBeVisible();
        expect(navigation.invalidate).not.toHaveBeenCalled();
        await confirmDeletion();

        await expect.element(toast('Wine deleted successfully')).toBeVisible();
    });
});

describe('the filters of the wines', () => {
    it.each([
        ['All colors', 'White', ['Asti du Test']],
        ['All types', 'Still', ['Clos du Test', 'Barolo du Test']],
        ['All countries', 'France', ['Clos du Test']],
        ['All regions', 'Piedmont', ['Barolo du Test', 'Asti du Test']],
        ['All appellations', 'Barolo', ['Barolo du Test']]
    ])('%s keeps the wines of %s', async (name, option, wines) => {
        await showWines();

        await choose(name, option);

        await expect.element(page.getByRole('listitem')).toHaveLength(wines.length);
        for (const wine of wines) await expect.element(row(wine)).toBeVisible();
    });

    it('offer only the regions and appellations of the place chosen, and forget the others', async () => {
        await showWines();
        await choose('All regions', 'Loire');
        await choose('All appellations', 'Chinon');

        await choose('All countries', 'Italy');

        await expect.element(filter('All regions')).toHaveTextContent('All regions');
        await expect.element(filter('All appellations')).toHaveTextContent('All appellations');
        await expect.element(page.getByRole('listitem')).toHaveLength(2);
        expect(await offered('All regions')).toEqual(['All regions', 'Piedmont']);
        expect(await offered('All appellations')).toEqual(['All appellations', 'Barolo', 'Asti']);
    });

    it.each([
        ['All colors', 'Red'],
        ['All types', 'Still'],
        ['All countries', 'France'],
        ['All regions', 'Loire'],
        ['All appellations', 'Chinon']
    ])('start again from the first page: %s', async (name, option) => {
        const numbered = (_: unknown, i: number) => ({
            ...chinon,
            id: `${i}`,
            name: `Clos ${i + 10}`
        });
        await showWines(Array.from({ length: 21 }, numbered));
        await page.getByRole('button', { name: 'Next' }).click();
        await expect.element(row('Clos 20')).toBeVisible();

        await choose(name, option);

        await expect.element(row('Clos 10')).toBeVisible();
    });

    it('leave no wine for a search that nothing matches, until they are cleared', async () => {
        await showWines();
        await choose('All colors', 'White');
        await page.getByRole('textbox').fill('chinon');
        await expect.element(page.getByText('Nothing matches your search.')).toBeVisible();

        await page.getByRole('button', { name: 'Clear filters' }).click();
        await expect.element(filter('All colors')).toHaveTextContent('All colors');
        await expect.element(page.getByRole('listitem')).toHaveLength(1);
        await page.getByRole('button', { name: 'Clear the search' }).click();

        await expect.element(page.getByRole('listitem')).toHaveLength(3);
    });
});
