import type { ComponentProps } from 'svelte';
import { describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { show, toast } from '../../../test/browser/render.svelte';
import { actionRefusal, actionSuccess, answerRequests } from '../../../test/browser/requests';
import { page as appPage } from '../../../test/browser/sveltekit.svelte';
import ProducerForm from './ProducerForm.svelte';

const name = page.getByRole('textbox', { name: 'Producer name *' });
const country = page.getByRole('combobox', { name: 'Country' });
const region = page.getByRole('combobox', { name: 'Region' });
const save = page.getByRole('button', { name: 'Save' });

type Producer = ComponentProps<typeof ProducerForm>['producer'];

const estate: Producer = {
    id: 'estate',
    name: 'Domaine du Test',
    countryId: 'france',
    regionId: 'bordeaux',
    website: 'https://estate.example',
    contact: '1 Test Street',
    description: 'By the river',
    imageId: 'photo'
};

async function showForm(producer: Producer = null) {
    const references = {
        ...appPage.data.references,
        countries: [
            { id: 'france', name: 'France' },
            { id: 'italy', name: 'Italy' }
        ],
        regions: [
            { id: 'bordeaux', name: 'Bordeaux', countryId: 'france', countryName: 'France' },
            { id: 'piedmont', name: 'Piedmont', countryId: 'italy', countryName: 'Italy' }
        ]
    };
    appPage.data = { ...appPage.data, references };
    const onSaved = vi.fn();
    await show(ProducerForm, {
        producer,
        imageUrl: producer ? '/uploads/estate.jpg' : undefined,
        thisOpening: () => () => true,
        onSaved,
        onCancel: () => {}
    });
    return onSaved;
}

describe('ProducerForm', () => {
    it('saves the name typed and the region chosen from the keyboard, with its country', async () => {
        const onSaved = await showForm();
        const producer = { id: 'saved', name: 'Domaine du Test', imageId: null };
        const sent = answerRequests(actionSuccess({ producer }));

        await name.fill('Domaine du Test');
        await region.click();
        await userEvent.keyboard('pied{ArrowDown}{Enter}');
        await expect.element(country).toHaveValue('Italy');
        await save.click();

        await expect.poll(() => onSaved).toHaveBeenCalledWith(producer, true);
        expect(sent).toMatchObject([{ method: 'POST', url: '/producers?/createProducer' }]);
        expect(Object.fromEntries(sent[0].body as URLSearchParams)).toMatchObject({
            name: 'Domaine du Test',
            regionId: 'piedmont',
            countryId: 'italy'
        });
    });

    it('shows under the field why the server refused the name, and keeps it', async () => {
        const onSaved = await showForm();
        answerRequests(actionRefusal(409, 'duplicate_name'));

        await name.fill('Domaine du Test');
        await save.click();

        await expect.element(toast('An item with this name already exists.')).toBeVisible();
        await expect.element(name).toHaveAccessibleDescription(/already exists/);
        await expect.element(name).toHaveFocus();
        await expect.element(name).toHaveValue('Domaine du Test');
        await expect.element(save).toBeEnabled();
        expect(onSaved).not.toHaveBeenCalled();
    });

    it('edits a producer from its values, and sends those left as they are too', async () => {
        const onSaved = await showForm(estate);
        const saved = { ...estate, name: 'Clos du Test' };
        const pending = Promise.withResolvers<Response>();
        const sent = answerRequests(pending.promise);

        await expect.element(name).toHaveValue('Domaine du Test');
        await name.fill('Clos du Test');
        await save.click();
        await expect.element(page.getByRole('button', { name: 'Saving…' })).toBeDisabled();
        pending.resolve(actionSuccess({ producer: saved }));

        await expect.poll(() => onSaved).toHaveBeenCalledWith(saved, true);
        expect(sent).toMatchObject([{ method: 'POST', url: '/producers?/updateProducer' }]);
        expect(Object.fromEntries(sent[0].body as URLSearchParams)).toEqual({
            ...estate,
            name: 'Clos du Test'
        });
    });

    // BUG-27: the region gave its country back at once.
    it('keeps another country chosen, and clears the region that is not in it', async () => {
        await showForm(estate);
        const sent = answerRequests(actionSuccess({ producer: estate }));

        await country.fill('Italy');
        await userEvent.keyboard('{Enter}');

        await expect.element(country).toHaveValue('Italy');
        await expect.element(region).toHaveValue('');
        await save.click();
        await expect.poll(() => sent).toHaveLength(1);
        expect(Object.fromEntries(sent[0].body as URLSearchParams)).toMatchObject({
            countryId: 'italy',
            regionId: ''
        });
    });

    it('clears the region with its country', async () => {
        await showForm(estate);

        await country.click();
        await page.getByRole('option', { name: 'Clear selection' }).click();

        await expect.element(country).toHaveValue('');
        await expect.element(region).toHaveValue('');
    });

    it('keeps the region when its own country is chosen again in the list', async () => {
        await showForm(estate);

        await country.click();
        await page.getByRole('option', { name: 'France' }).click();

        await expect.element(page.getByRole('option')).toHaveLength(0);
        await expect.element(region).toHaveValue('Bordeaux');
    });

    it('starts from the country of the region, which may have moved to another one', async () => {
        await showForm({ ...estate!, countryId: 'italy' });

        await expect.element(country).toHaveValue('France');
        await expect.element(region).toHaveValue('Bordeaux');
    });

    it('offers the regions of the country chosen', async () => {
        await showForm();

        await country.fill('Italy');
        await userEvent.keyboard('{Enter}');
        await region.click();

        await expect.element(page.getByRole('option')).toMatchTextContent('Piedmont');
    });

    it('sends nothing while a field is wrong, and forgets the error once it is changed', async () => {
        await showForm();
        const sent = answerRequests();
        const website = page.getByRole('textbox', { name: 'Website' });

        await name.fill('Domaine du Test');
        await website.fill('estate');
        await save.click();

        await expect.element(website).toHaveFocus();
        await expect.element(website).toHaveAttribute('aria-invalid', 'true');
        await website.fill('https://estate.example');
        await expect.element(website).not.toHaveAttribute('aria-invalid');
        expect(sent).toEqual([]);
    });

    it('keeps what was typed when the network is lost, and saves again', async () => {
        const onSaved = await showForm();
        const producer = { id: 'saved', name: 'Domaine du Test', imageId: null };
        answerRequests('lost', actionSuccess({ producer }));

        await name.fill('Domaine du Test');
        await save.click();
        await expect.element(toast(/Something went wrong/)).toBeVisible();
        await expect.element(name).toHaveValue('Domaine du Test');
        expect(onSaved).not.toHaveBeenCalled();
        await save.click();

        await expect.poll(() => onSaved).toHaveBeenCalledWith(producer, true);
    });
});
