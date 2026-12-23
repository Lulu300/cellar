import { describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { show, toast } from '../../../test/browser/render.svelte';
import { actionRefusal, actionSuccess, answerRequests } from '../../../test/browser/requests';
import { page as appPage } from '../../../test/browser/sveltekit.svelte';
import ProducerForm from './ProducerForm.svelte';

const name = page.getByRole('textbox', { name: 'Producer name *' });
const save = page.getByRole('button', { name: 'Save' });

async function showForm() {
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
    await show(ProducerForm, { producer: null, onSaved, onCancel: () => {} });
    return onSaved;
}

describe('ProducerForm', () => {
    it('saves the name typed and the region chosen from the keyboard, with its country', async () => {
        const onSaved = await showForm();
        const producer = { id: 'saved', name: 'Domaine du Test', imageId: null };
        const sent = answerRequests(actionSuccess({ producer }));

        await name.fill('Domaine du Test');
        await page.getByRole('combobox', { name: 'Region' }).click();
        await userEvent.keyboard('pied{ArrowDown}{Enter}');
        await expect.element(page.getByRole('combobox', { name: 'Country' })).toHaveValue('Italy');
        await save.click();

        await expect.poll(() => onSaved).toHaveBeenCalledWith(producer);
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
});
