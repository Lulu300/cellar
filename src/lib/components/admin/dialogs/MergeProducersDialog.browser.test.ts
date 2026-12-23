import { describe, expect, it } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { ADMIN_DATA, CELLAR } from '#lib/shared/dependencies.js';
import type { ProducerDTO } from '#lib/shared/dto.js';
import { show, toast } from '../../../../test/browser/render.svelte';
import { answerRequests, apiRefusal } from '../../../../test/browser/requests';
import { navigation } from '../../../../test/browser/sveltekit.svelte';
import MergeProducersDialog from './MergeProducersDialog.svelte';

const producer = (fields: Partial<ProducerDTO> & { id: string; name: string }): ProducerDTO => ({
    countryId: null,
    countryName: null,
    regionId: null,
    regionName: null,
    website: null,
    contact: null,
    description: null,
    imageId: null,
    wineCount: 0,
    bottleCount: 0,
    consumedCount: 0,
    createdAt: new Date(0),
    updatedAt: new Date(0),
    ...fields
});

const estate = producer({
    id: 'estate',
    name: 'Domaine du Test',
    countryId: 'france',
    countryName: 'France',
    regionId: 'loire',
    regionName: 'Loire',
    website: 'https://estate.example',
    description: 'By the river',
    imageId: 'estate-photo',
    wineCount: 4
});
/** The estate again: another place, website and photo, the same description, and a contact. */
const typo = producer({
    id: 'typo',
    name: 'Dom. du Test',
    countryId: 'france',
    countryName: 'France',
    website: 'https://typo.example',
    contact: '1 Test Street',
    description: 'By the river',
    imageId: 'typo-photo',
    wineCount: 2
});
const nameOnly = producer({ id: 'name-only', name: 'Clos Vide', wineCount: 1 });

const dialog = page.getByRole('dialog', { name: 'Merge two producers' });
const keptField = dialog.getByRole('combobox', { name: 'Producer kept' });
const mergedField = dialog.getByRole('combobox', {
    name: 'Producer merged into it, then deleted'
});
const merge = dialog.getByRole('button', { name: 'Merge' });
/** The value of a field, named by its producer; a photo has no text of its own. */
const value = (name: string) => dialog.getByRole('radio', { name });
const merged = () => Response.json(estate);

const showDialog = () =>
    show(MergeProducersDialog, {
        open: true,
        producers: [estate, typo, nameOnly],
        imageUrls: new Map([
            ['estate-photo', '/uploads/estate.jpg'],
            ['typo-photo', '/uploads/typo.jpg']
        ])
    });

async function choose(field: typeof keptField, name: string) {
    await field.fill(name);
    await userEvent.keyboard('{Enter}');
    await expect.element(field).toHaveValue(name);
}

describe('MergeProducersDialog', () => {
    it('asks for each value that both have, then merges with the ones chosen', async () => {
        const props = await showDialog();
        const sent = answerRequests(merged());
        await expect.element(merge).toBeDisabled();

        await choose(keptField, 'Domaine du Test');
        await choose(mergedField, 'Dom. du Test');

        await expect.element(keptField).toHaveAccessibleDescription('4 wines');
        await expect.element(mergedField).toHaveAccessibleDescription('2 wines');
        // The place, the website and the photo, but not the description, the same for both
        await expect.element(dialog.getByRole('radio')).toHaveLength(6);
        await expect
            .element(dialog.getByText('Taken from the producer merged: Address and contact'))
            .toBeVisible();

        await value('Domaine du Test Loire, France').click();
        await value('Dom. du Test https://typo.example').click();
        await expect.element(merge).toBeDisabled();
        await expect.element(merge).toHaveAccessibleDescription(/choose the one to keep/);
        await value('Dom. du Test').click();
        await expect.element(merge).toHaveAccessibleDescription('');
        await merge.click();

        await expect
            .element(toast('Dom. du Test merged into Domaine du Test: 2 wines moved'))
            .toBeVisible();
        await expect.element(dialog).not.toBeInTheDocument();
        expect(props.open).toBe(false);
        expect(sent).toEqual([
            {
                method: 'POST',
                url: '/api/admin/merge-producers',
                body: {
                    keptId: 'estate',
                    mergedId: 'typo',
                    choices: { place: 'kept', website: 'merged', imageId: 'merged' }
                }
            }
        ]);
        expect(navigation.invalidate.mock.calls).toEqual([[ADMIN_DATA], [CELLAR]]);
    });

    it('shows the photos to choose from', async () => {
        await showDialog();

        await choose(keptField, 'Domaine du Test');
        await choose(mergedField, 'Dom. du Test');

        const photos = dialog.getByRole('presentation');
        await expect.element(photos).toHaveLength(2);
        const sources = photos.elements().map((photo) => photo.getAttribute('src'));
        expect(sources[0]).toMatch(/estate/);
        expect(sources[1]).toMatch(/typo/);
    });

    it('forgets the values chosen once another producer is chosen', async () => {
        await showDialog();
        await choose(keptField, 'Domaine du Test');
        await choose(mergedField, 'Dom. du Test');
        await value('Domaine du Test Loire, France').click();
        await value('Domaine du Test https://estate.example').click();
        await value('Domaine du Test').click();
        await expect.element(merge).toBeEnabled();

        // Nothing to choose with a producer that only has a name
        await choose(mergedField, 'Clos Vide');
        await expect.element(dialog.getByRole('radio')).toHaveLength(0);
        await expect.element(merge).toBeEnabled();
        await choose(mergedField, 'Dom. du Test');

        await expect.element(dialog.getByRole('radio', { checked: true })).toHaveLength(0);
        await expect.element(merge).toBeDisabled();
    });

    it('does not offer to merge a producer into itself', async () => {
        await showDialog();
        await choose(keptField, 'Domaine du Test');

        await mergedField.click();
        const names = () =>
            page
                .getByRole('option')
                .elements()
                .map((option) => option.textContent);
        await expect.poll(names).toHaveLength(2);
        expect(names().join()).not.toContain('Domaine du Test');
        await choose(mergedField, 'Dom. du Test');

        await keptField.clear();
        await expect.poll(names).toHaveLength(2);
        expect(names().join()).not.toContain('Dom. du Test');
    });

    it('keeps the choices when the server refuses or cannot be reached, and merges again', async () => {
        const props = await showDialog();
        const pending = Promise.withResolvers<Response>();
        const sent = answerRequests(apiRefusal(503, 'writes_held'), 'lost', pending.promise);
        const chosen = dialog.getByRole('radio', { checked: true });
        await choose(keptField, 'Domaine du Test');
        await choose(mergedField, 'Dom. du Test');
        await value('Domaine du Test Loire, France').click();
        await value('Dom. du Test https://typo.example').click();
        await value('Dom. du Test').click();

        await merge.click();
        await expect.element(toast(/A restore, an import or a wipe is in progress/)).toBeVisible();
        await expect.element(chosen).toHaveLength(3);
        await merge.click();
        await expect.element(toast(/server could not be reached/)).toBeVisible();
        await expect.element(chosen).toHaveLength(3);
        expect(props.open).toBe(true);

        await merge.click();
        // A second click while the merge runs would merge a producer already deleted.
        await expect.element(merge).toBeDisabled();
        pending.resolve(merged());

        await expect.element(dialog).not.toBeInTheDocument();
        const choices = { place: 'kept', website: 'merged', imageId: 'merged' };
        expect(sent.map(({ body }) => body)).toEqual(
            Array(3).fill({ keptId: 'estate', mergedId: 'typo', choices })
        );
    });

    // BUG-56: the message named the producers chosen when the answer came.
    it('names the producers and the wines of the merge sent, whatever is chosen meanwhile', async () => {
        const props = await showDialog();
        const pending = Promise.withResolvers<Response>();
        const sent = answerRequests(pending.promise);
        await choose(keptField, 'Domaine du Test');
        await choose(mergedField, 'Clos Vide');

        await merge.click();
        await expect.poll(() => sent).toHaveLength(1);
        await dialog.getByRole('button', { name: 'Cancel' }).click();
        await expect.element(dialog).not.toBeInTheDocument();
        props.open = true;
        await choose(mergedField, 'Dom. du Test');
        await choose(keptField, 'Clos Vide');
        pending.resolve(merged());

        await expect
            .element(toast('Clos Vide merged into Domaine du Test: 1 wine moved'))
            .toBeVisible();
    });

    // BUG-39: the dialog kept the producers that it opened with, and showed nothing to choose.
    it('shows the choice that the server asks for after a change elsewhere, and keeps the others', async () => {
        const props = await showDialog();
        const reloaded = Promise.withResolvers<void>();
        const sent = answerRequests(
            apiRefusal(409, 'merge_choice_needed', { fields: ['contact'] }),
            merged()
        );
        navigation.invalidate.mockImplementationOnce(async () => {
            await reloaded.promise;
            props.producers = [{ ...estate, contact: '2 Test Street' }, typo, nameOnly];
        });
        await choose(keptField, 'Domaine du Test');
        await choose(mergedField, 'Dom. du Test');
        await value('Domaine du Test Loire, France').click();
        await value('Dom. du Test https://typo.example').click();
        await value('Dom. du Test').click();

        await merge.click();
        await expect.element(toast(/choose the one to keep/)).toBeVisible();
        expect(navigation.invalidate.mock.calls).toEqual([[ADMIN_DATA]]);
        await expect.element(merge).toBeDisabled();
        reloaded.resolve();
        await expect.element(value('Domaine du Test 2 Test Street')).toBeVisible();
        // The list of the first field would hide the choice.
        await new Promise(requestAnimationFrame);
        await expect.element(page.getByRole('listbox')).not.toBeInTheDocument();
        await value('Domaine du Test 2 Test Street').click();
        await expect.element(dialog.getByRole('radio', { checked: true })).toHaveLength(4);
        await merge.click();

        await expect.element(dialog).not.toBeInTheDocument();
        expect(sent[1].body).toMatchObject({
            choices: { place: 'kept', website: 'merged', imageId: 'merged', contact: 'kept' }
        });
    });

    it.each([
        ['success', merged(), 'Clos Vide merged into Domaine du Test: 1 wine moved'],
        [
            'refusal',
            apiRefusal(503, 'writes_held'),
            /^\s*Merge two producers: A restore, an import or a wipe is in progress/
        ]
    ])(
        'tells a %s that comes once closed, and leaves the dialog opened since',
        async (_, late, told) => {
            const props = await showDialog();
            const answer = Promise.withResolvers<Response>();
            const sent = answerRequests(answer.promise);
            await choose(keptField, 'Domaine du Test');
            await choose(mergedField, 'Clos Vide');
            await merge.click();
            await expect.poll(() => sent).toHaveLength(1);
            await dialog.getByRole('button', { name: 'Cancel' }).click();
            await expect.element(dialog).not.toBeInTheDocument();
            props.open = true;
            await choose(keptField, 'Dom. du Test');
            await choose(mergedField, 'Clos Vide');

            answer.resolve(late);

            await expect.element(toast(told)).toBeVisible();
            await expect.element(merge).toBeEnabled();
            await expect.element(keptField).toHaveValue('Dom. du Test');
            expect(props.open).toBe(true);
        }
    );

    it('starts without producers each time it opens', async () => {
        const props = await showDialog();
        await choose(keptField, 'Domaine du Test');
        await choose(mergedField, 'Clos Vide');

        await dialog.getByRole('button', { name: 'Cancel' }).click();
        await expect.element(dialog).not.toBeInTheDocument();
        props.open = true;

        await expect.element(keptField).toHaveValue('');
        await expect.element(mergedField).toHaveValue('');
        await expect.element(merge).toBeDisabled();
    });
});
