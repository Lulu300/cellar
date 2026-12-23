import type { ComponentProps } from 'svelte';
import { describe, expect, it } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import type { ReferenceRow, ReferenceSlug } from '#lib/shared/reference-tables.js';
import { show, toast } from '../../../../test/browser/render.svelte';
import { answerRequests, apiRefusal } from '../../../../test/browser/requests';
import { navigation, page as appPage } from '../../../../test/browser/sveltekit.svelte';
import EntityPage from './+page.svelte';

type PageData = ComponentProps<typeof EntityPage>['data'];

const france = { id: 'france', name: 'France' };
const loire = { id: 'loire', name: 'Loire', countryId: 'france', countryName: 'France' };
const chinon = {
    id: 'chinon',
    name: 'Chinon',
    regionId: 'loire',
    regionName: 'Loire',
    countryName: 'France'
};

const showEntries = (slug: ReferenceSlug, items: ReferenceRow[]) =>
    show(EntityPage, {
        params: { entity: slug },
        data: {
            ...appPage.data,
            slug,
            items,
            imageUrls: new Map(),
            references: { ...appPage.data.references, countries: [france], regions: [loire] }
        } as PageData,
        form: undefined
    });

const row = (name: string) => page.getByRole('listitem').filter({ hasText: name });
const question = page.getByRole('dialog', { name: 'Confirm' });

describe('an entry of a reference list', () => {
    it('is deleted once confirmed', async () => {
        await showEntries('countries', [france, { id: 'italy', name: 'Italy' }]);
        const sent = answerRequests(new Response(null, { status: 204 }));

        await row('Italy').getByRole('button', { name: 'Delete' }).click();
        await expect.element(question).toMatchTextContent('delete the country "Italy"');
        expect(sent).toEqual([]);
        await question.getByRole('button', { name: 'Delete' }).click();

        await expect.element(toast('Country deleted successfully')).toBeVisible();
        expect(sent).toMatchObject([{ method: 'DELETE', url: '/api/countries/italy' }]);
    });

    it('stays when the question is declined', async () => {
        await showEntries('countries', [france]);
        const sent = answerRequests();

        await row('France').getByRole('button', { name: 'Delete' }).click();
        await question.getByRole('button', { name: 'Cancel' }).click();

        await expect.element(question).not.toBeInTheDocument();
        expect(sent).toEqual([]);
    });

    it('says beside it why it cannot be deleted, until it is', async () => {
        await showEntries('countries', [france, { id: 'italy', name: 'Italy' }]);
        const reason = 'This item still holds 2 regions, so it cannot be deleted.';
        answerRequests(
            apiRefusal(409, 'in_use', { usedBy: 'regions', count: 2 }),
            'lost',
            new Response(null, { status: 204 })
        );
        const confirmDeletion = async () => {
            await row('France').getByRole('button', { name: 'Delete' }).click();
            await question.getByRole('button', { name: 'Delete' }).click();
        };

        await confirmDeletion();
        await expect.element(toast(reason)).toBeVisible();
        await expect.element(row('France')).toMatchTextContent(reason);
        await expect.element(row('Italy')).not.toMatchTextContent(reason);
        expect(navigation.invalidate).not.toHaveBeenCalled();
        // It covers the buttons of the list.
        await toast(reason).getByRole('button', { name: 'Close notification' }).click();
        await confirmDeletion();
        await expect.element(toast(/server could not be reached/)).toBeVisible();
        await expect.element(row('France')).not.toMatchTextContent(reason);
        await confirmDeletion();

        await expect.element(toast('Country deleted successfully')).toBeVisible();
    });
});

describe('the form of a reference list', () => {
    it('edits the entry clicked, and is empty for a new one', async () => {
        await showEntries('regions', [loire, { ...loire, id: 'jura', name: 'Jura' }]);
        const dialog = page.getByRole('dialog');
        const name = dialog.getByRole('textbox', { name: 'Region name' });

        await row('Jura').getByRole('button', { name: 'Edit' }).click();
        await expect.element(dialog).toHaveAccessibleName('Edit region');
        await expect.element(name).toHaveValue('Jura');
        await expect
            .element(dialog.getByRole('combobox', { name: 'Country' }))
            .toHaveTextContent('France');
        await dialog.getByRole('button', { name: 'Cancel' }).click();
        await page.getByRole('button', { name: 'Add region' }).click();

        await expect.element(dialog).toHaveAccessibleName('Add region');
        await expect.element(name).toHaveValue('');
    });

    it('knows the entries of the list, which a new one cannot repeat', async () => {
        await showEntries('countries', [france]);
        answerRequests(Response.json(france));

        await page.getByRole('button', { name: 'Add country' }).click();
        const dialog = page.getByRole('dialog', { name: 'Add country' });
        await dialog.getByRole('textbox', { name: 'Country name' }).fill('france');
        await dialog.getByRole('button', { name: 'Add' }).click();

        await expect.element(toast('An item with this name already exists.')).toBeVisible();
    });

    it('offers the regions as the parents of an appellation', async () => {
        await showEntries('appellations', [chinon]);

        await row('Chinon').getByRole('button', { name: 'Edit' }).click();

        await expect
            .element(page.getByRole('dialog').getByRole('combobox', { name: 'Region' }))
            .toHaveTextContent('Loire (France)');
    });
});

describe('a reference list', () => {
    it('finds an entry by the name of its place, and shows all once the search is cleared', async () => {
        await showEntries('appellations', [
            chinon,
            {
                ...chinon,
                id: 'barolo',
                name: 'Barolo',
                regionName: 'Piedmont',
                countryName: 'Italy'
            }
        ]);

        await page.getByRole('textbox', { name: 'Search appellations…' }).fill('loire');
        await expect.element(page.getByRole('listitem')).toHaveLength(1);
        await expect.element(row('Chinon')).toMatchTextContent('Loire, France');
        await page.getByRole('button', { name: 'Clear the search' }).click();

        await expect.element(page.getByRole('listitem')).toHaveLength(2);
        await expect.element(page.getByRole('textbox')).toHaveValue('');
    });

    it('goes to its next page', async () => {
        const countries = Array.from({ length: 11 }, (_, i) => ({
            id: `${i}`,
            name: `Country ${10 + i}`
        }));
        await showEntries('countries', countries);
        await expect.element(page.getByRole('listitem')).toHaveLength(10);

        await page.getByRole('button', { name: 'Next' }).click();

        await expect.element(page.getByRole('listitem')).toHaveLength(1);
        await expect.element(row('Country 20')).toBeVisible();
    });

    it('says when it is empty', async () => {
        await showEntries('origins', []);

        await expect.element(page.getByText('Nothing here yet.')).toBeVisible();
    });

    it('offers to merge producers, but no other entries', async () => {
        const props = await showEntries('producers', [
            { id: 'estate', name: 'Domaine du Test', wineCount: 2 }
        ]);
        await expect.element(row('Domaine du Test')).toMatchTextContent('2 wines');

        const merge = page.getByRole('button', { name: 'Merge two producers' });
        await merge.click();
        const dialog = page.getByRole('dialog', { name: 'Merge two producers' });
        await dialog.getByRole('combobox', { name: 'Producer kept' }).click();
        await expect.element(page.getByRole('option')).toMatchTextContent('Domaine du Test');
        await userEvent.keyboard('{Escape}');
        await dialog.getByRole('button', { name: 'Cancel' }).click();
        await expect.element(dialog).not.toBeInTheDocument();
        props.data = { ...props.data, slug: 'countries', items: [france] };

        await expect.element(row('France')).toBeVisible();
        await expect.element(merge).not.toBeInTheDocument();
    });
});
