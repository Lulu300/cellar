import { describe, expect, it } from 'vitest';
import { page } from 'vitest/browser';
import { ADMIN_DATA, CELLAR } from '#lib/shared/dependencies.js';
import type { ReferenceRow, ReferenceSlug } from '#lib/shared/reference-tables.js';
import { show, toast } from '../../../test/browser/render.svelte';
import { answerRequests, apiRefusal } from '../../../test/browser/requests';
import { navigation } from '../../../test/browser/sveltekit.svelte';
import EntityFormDialog from './EntityFormDialog.svelte';
import { REFERENCE_ENTITIES } from './entities';

const france = { id: 'france', name: 'France' };
const italy = { id: 'italy', name: 'Italy' };
const loire = { id: 'loire', name: 'Loire', countryId: 'france', countryName: 'France' };

const dialog = page.getByRole('dialog');
const add = dialog.getByRole('button', { name: 'Add' });
const save = dialog.getByRole('button', { name: 'Save' });
const regionName = dialog.getByRole('textbox', { name: 'Region name' });
const country = dialog.getByRole('combobox', { name: 'Country' });

const showForm = (
    slug: ReferenceSlug,
    props: Partial<Record<'items' | 'parents', ReferenceRow[]>> & { editing?: ReferenceRow } = {}
) =>
    show(EntityFormDialog, {
        open: true,
        entity: REFERENCE_ENTITIES[slug],
        editing: null,
        items: [],
        parents: [],
        ...props
    });

describe('EntityFormDialog', () => {
    it('adds a region to its country, once both are given', async () => {
        const props = await showForm('regions', { parents: [france, italy] });
        const saved = { id: 'piedmont', name: 'Piedmont', countryId: 'italy' };
        const sent = answerRequests(Response.json(saved, { status: 201 }));
        await expect.element(dialog).toHaveAccessibleName('Add region');
        await expect.element(add).toBeDisabled();
        await expect
            .element(add)
            .toHaveAccessibleDescription(
                'Enter a name to save it. Choose the country of the region.'
            );

        await regionName.fill('  Piedmont ');
        await expect.element(add).toHaveAccessibleDescription('Choose the country of the region.');
        await country.click();
        await page.getByRole('option', { name: 'Italy' }).click();
        await add.click();

        await expect.element(toast('Region added successfully')).toBeVisible();
        await expect.element(dialog).not.toBeInTheDocument();
        expect(props.open).toBe(false);
        expect(sent).toEqual([
            {
                method: 'POST',
                url: '/api/regions',
                body: { name: 'Piedmont', countryId: 'italy' }
            }
        ]);
        expect(navigation.invalidate.mock.calls).toEqual([[ADMIN_DATA], [CELLAR]]);
    });

    it('edits an entry from its own name and parent', async () => {
        await showForm('regions', { editing: loire, items: [loire], parents: [france, italy] });
        const sent = answerRequests(Response.json({ ...loire, name: 'Loire Valley' }));
        await expect.element(dialog).toHaveAccessibleName('Edit region');
        await expect.element(regionName).toHaveValue('Loire');
        await expect.element(country).toHaveTextContent('France');

        await regionName.fill('Loire Valley');
        await save.click();

        await expect.element(toast('Region updated successfully')).toBeVisible();
        await expect.element(dialog).not.toBeInTheDocument();
        expect(sent).toEqual([
            {
                method: 'PUT',
                url: '/api/regions/loire',
                body: { name: 'Loire Valley', countryId: 'france' }
            }
        ]);
    });

    it('says that the name exists already when the server answers an entry of the list', async () => {
        const props = await showForm('regions', { items: [loire], parents: [france] });
        answerRequests(Response.json(loire));

        await regionName.fill('loire');
        await country.click();
        await page.getByRole('option', { name: 'France' }).click();
        await add.click();

        await expect
            .element(toast('This country already has a region with this name.'))
            .toBeVisible();
        await expect.element(regionName).toHaveValue('loire');
        await expect.element(add).toBeEnabled();
        expect(props.open).toBe(true);
        expect(navigation.invalidate).not.toHaveBeenCalled();
    });

    it('keeps the name when the server refuses or cannot be reached, and saves again', async () => {
        const props = await showForm('countries', { editing: france, items: [france, italy] });
        const pending = Promise.withResolvers<Response>();
        const sent = answerRequests(apiRefusal(409, 'duplicate_name'), 'lost', pending.promise);
        const name = dialog.getByRole('textbox', { name: 'Country name' });

        await name.fill('Italy');
        await save.click();
        await expect.element(toast('An item with this name already exists.')).toBeVisible();
        await expect.element(name).toHaveValue('Italy');
        await name.fill('Italia');
        await save.click();
        await expect.element(toast(/server could not be reached/)).toBeVisible();
        await expect.element(name).toHaveValue('Italia');
        expect(props.open).toBe(true);
        expect(navigation.invalidate).not.toHaveBeenCalled();

        await save.click();
        await expect.element(save).toBeDisabled();
        pending.resolve(Response.json({ id: 'france', name: 'Italia' }));

        await expect.element(dialog).not.toBeInTheDocument();
        expect(sent.map(({ body }) => body)).toEqual([
            { name: 'Italy' },
            { name: 'Italia' },
            { name: 'Italia' }
        ]);
    });

    it('gives a wine colour the shade of its name, until another one is picked', async () => {
        await showForm('wine-colors');
        const sent = answerRequests(Response.json({ id: 'red', name: 'Red' }, { status: 201 }));
        const shade = dialog.getByLabelText('Shade');

        await dialog.getByRole('textbox', { name: 'Color name' }).fill('Red');
        await expect.element(shade).toHaveValue('#7b1e2b');
        await shade.fill('#aa0000');
        await add.click();

        await expect.element(toast('Wine color added successfully')).toBeVisible();
        expect(sent[0].body).toEqual({ name: 'Red', hex: '#aa0000' });
    });

    it('keeps the shade of a wine colour that only changes its name', async () => {
        const red = { id: 'red', name: 'Red', hex: '#123456' };
        await showForm('wine-colors', { editing: red, items: [red] });
        const sent = answerRequests(Response.json({ ...red, name: 'White' }));

        await dialog.getByRole('textbox', { name: 'Color name' }).fill('White');
        await save.click();

        await expect.element(toast('Wine color updated successfully')).toBeVisible();
        expect(sent[0].body).toEqual({ name: 'White', hex: '#123456' });
    });

    it('starts afresh each time it opens', async () => {
        const props = await showForm('appellations', { parents: [loire] });
        const name = dialog.getByRole('textbox', { name: 'Appellation name' });
        const region = dialog.getByRole('combobox', { name: 'Region' });
        await name.fill('Chinon');
        await region.click();
        await page.getByRole('option', { name: 'Loire (France)' }).click();
        await expect.element(add).toBeEnabled();

        await dialog.getByRole('button', { name: 'Cancel' }).click();
        await expect.element(dialog).not.toBeInTheDocument();
        props.open = true;

        await expect.element(name).toHaveValue('');
        await expect.element(region).toHaveTextContent('Select a region…');
        await expect.element(add).toBeDisabled();
    });

    it.each([
        [
            'refusal',
            apiRefusal(409, 'duplicate_name'),
            'Edit country: An item with this name already exists.'
        ],
        [
            'success',
            Response.json({ id: 'france', name: 'Francia' }),
            'Country updated successfully'
        ]
    ])(
        'tells a %s that comes once closed, and leaves the form opened since',
        async (_, late, told) => {
            const props = await showForm('countries', { editing: france, items: [france, italy] });
            const answer = Promise.withResolvers<Response>();
            answerRequests(answer.promise);
            const name = dialog.getByRole('textbox', { name: 'Country name' });

            await name.fill('Francia');
            await save.click();
            await dialog.getByRole('button', { name: 'Cancel' }).click();
            await expect.element(dialog).not.toBeInTheDocument();
            props.editing = italy;
            props.open = true;
            await name.fill('Italia');
            answer.resolve(late);

            await expect.element(toast(told)).toBeVisible();
            await expect.element(save).toBeEnabled();
            await expect.element(name).toHaveValue('Italia');
            expect(props.open).toBe(true);
        }
    );

    it('names what was done to the entry sent, not to the one shown since', async () => {
        const props = await showForm('countries', { editing: france, items: [france] });
        const answer = Promise.withResolvers<Response>();
        answerRequests(answer.promise);

        await save.click();
        await dialog.getByRole('button', { name: 'Cancel' }).click();
        await expect.element(dialog).not.toBeInTheDocument();
        props.editing = null;
        props.open = true;
        await expect.element(add).toBeVisible();
        answer.resolve(Response.json(france));

        await expect.element(toast('Country updated successfully')).toBeVisible();
    });

    it('says that a new entry existed already, even once another table is shown', async () => {
        const props = await showForm('countries', { items: [france] });
        const answer = Promise.withResolvers<Response>();
        answerRequests(answer.promise);

        await dialog.getByRole('textbox', { name: 'Country name' }).fill('france');
        await add.click();
        await dialog.getByRole('button', { name: 'Cancel' }).click();
        await expect.element(dialog).not.toBeInTheDocument();
        Object.assign(props, { entity: REFERENCE_ENTITIES.regions, items: [loire] });
        answer.resolve(Response.json(france));

        await expect
            .element(toast('Add country: An item with this name already exists.'))
            .toBeVisible();
    });
});
