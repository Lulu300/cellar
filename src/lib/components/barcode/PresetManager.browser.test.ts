import { beforeEach, describe, expect, it } from 'vitest';
import { page } from 'vitest/browser';
import type { LabelPreset } from '#lib/shared/dto.js';
import { show, toast } from '../../../test/browser/render.svelte';
import { answerRequests, apiRefusal } from '../../../test/browser/requests';
import { navigation } from '../../../test/browser/sveltekit.svelte';
import { LabelOptions } from './label-options.svelte.js';
import PresetManager from './PresetManager.svelte';

const button = (name: string) => page.getByRole('button', { name });
const field = (name: string) => page.getByRole('textbox', { name });
const choice = page.getByRole('combobox', { name: 'Apply preset' });
const editor = page.getByRole('dialog', { name: 'Save as new preset' });
const manager = page.getByRole('dialog', { name: 'Manage label presets' });

function preset(id: string, values: Partial<LabelPreset> = {}): LabelPreset {
    return {
        id,
        name: `Sheet ${id}`,
        description: null,
        pageFormat: 'A4',
        labelWidth: 70,
        labelHeight: 40,
        marginTop: 5,
        marginLeft: 6,
        marginBottom: 7,
        marginRight: 8,
        padding: 1,
        labelPadding: 3,
        horizontalSpacing: 4,
        verticalSpacing: 5,
        codeType: 'barcode',
        showCodeValue: false,
        showBorder: true,
        createdAt: null,
        updatedAt: null,
        ...values
    } as LabelPreset;
}

let options: LabelOptions;
beforeEach(() => (options = new LabelOptions(() => 'WINE')));

const showPresets = (...presets: LabelPreset[]) => show(PresetManager, { presets, options });

/** Once the server has changed the presets, the page loads them again. */
function reloadWith(props: { presets: LabelPreset[] }, ...presets: LabelPreset[]) {
    navigation.invalidate.mockImplementation(async () => void (props.presets = presets));
}

async function choose(name: string) {
    await choice.click();
    await page.getByRole('option', { name }).click();
    // Alone in the page, the component has its buttons under the toast.
    await button('Close notification').click();
}

describe('PresetManager', () => {
    it('applies the preset chosen in the list to the layout', async () => {
        const old = { labelPadding: null, horizontalSpacing: null, verticalSpacing: null };
        await showPresets(preset('A', { description: 'Office' }), preset('B', old));

        await choose('Sheet A - Office');

        await expect.element(choice).toHaveTextContent('Sheet A - Office');
        expect(options.layout).toEqual({
            pageFormat: 'A4',
            labelWidth: 70,
            labelHeight: 40,
            marginTop: 5,
            marginLeft: 6,
            marginBottom: 7,
            marginRight: 8,
            labelPadding: 3,
            horizontalSpacing: 4,
            verticalSpacing: 5,
            codeType: 'barcode',
            showCodeValue: false,
            showBorder: true
        });

        // A preset older than the spacings, which had one padding for all
        await choose('Sheet B - No description');
        expect(options.layout).toMatchObject({
            labelPadding: 1,
            horizontalSpacing: 2,
            verticalSpacing: 2
        });
    });

    it('saves the layout under a name, once, and selects the new preset', async () => {
        const props = await showPresets();
        options.layout.labelWidth = 80;
        const answer = Promise.withResolvers<Response>();
        const sent = answerRequests(answer.promise);
        const saved = preset('new', { name: 'My sheet', labelWidth: 80 });
        reloadWith(props, saved);

        await button('Save new preset').click();
        const save = editor.getByRole('button', { name: 'Save new preset' });
        await expect.element(save).toBeDisabled();
        await expect
            .element(field('Preset name'))
            .toHaveAccessibleDescription('Enter a name to save the preset.');
        await field('Preset name').fill('  My sheet ');
        await field('Description (optional)').fill('For the printer');
        await save.click();
        await expect.element(editor.getByRole('button', { name: 'Saving…' })).toBeDisabled();
        answer.resolve(Response.json({ id: 'new', name: 'My sheet' }));

        await expect.element(toast('Saved preset: My sheet')).toBeVisible();
        await expect.element(editor).not.toBeInTheDocument();
        await expect.element(choice).toHaveTextContent('My sheet - No description');
        expect(sent).toEqual([
            {
                method: 'POST',
                url: '/api/admin/label-presets',
                body: {
                    ...options.layout,
                    name: 'My sheet',
                    description: 'For the printer'
                }
            }
        ]);
        expect(navigation.invalidate).toHaveBeenCalledWith('app:label-presets');
    });

    it('keeps what was typed when the preset is not saved, and saves it on a new try', async () => {
        await showPresets();
        const sent = answerRequests(
            apiRefusal(409, 'duplicate_name'),
            'lost',
            Response.json({ id: 'new', name: 'My sheet' })
        );
        await button('Save new preset').click();
        await field('Preset name').fill('My sheet');
        await field('Description (optional)').fill('For the printer');
        const save = editor.getByRole('button', { name: 'Save new preset' });

        await save.click();
        await expect
            .element(toast('Failed to save preset: An item with this name already exists.'))
            .toBeVisible();
        await save.click();
        await expect.element(toast('Error saving preset')).toBeVisible();
        await expect.element(field('Preset name')).toHaveValue('My sheet');
        await expect.element(field('Description (optional)')).toHaveValue('For the printer');
        expect(navigation.invalidate).not.toHaveBeenCalled();
        await save.click();

        await expect.element(editor).not.toBeInTheDocument();
        expect(sent).toHaveLength(3);
    });

    it('updates the preset applied with the layout as it is now', async () => {
        const applied = preset('A', { description: 'Office' });
        const props = await showPresets(applied, preset('B'));
        await expect.element(button('Update preset')).toBeDisabled();
        await choose('Sheet A - Office');
        options.layout.labelWidth = 90;
        const sent = answerRequests(
            apiRefusal(409, 'duplicate_name'),
            'lost',
            Response.json({ id: 'A', name: 'Sheet C' })
        );
        reloadWith(props, { ...applied, name: 'Sheet C' });

        await button('Update preset').click();
        const update = page.getByRole('dialog').getByRole('button', { name: 'Update preset' });
        await expect.element(field('Preset name')).toHaveValue('Sheet A');
        await expect.element(field('Description (optional)')).toHaveValue('Office');
        await field('Preset name').fill('Sheet C');
        await update.click();
        await expect.element(toast('An item with this name already exists.')).toBeVisible();
        await update.click();
        await expect.element(toast('Error updating preset')).toBeVisible();
        await expect.element(field('Preset name')).toHaveValue('Sheet C');
        await update.click();

        await expect.element(toast('Preset updated successfully')).toBeVisible();
        await expect.element(page.getByRole('dialog')).not.toBeInTheDocument();
        await expect.element(choice).toHaveTextContent('Sheet C - Office');
        const request = {
            method: 'PUT',
            url: '/api/admin/label-presets/A',
            body: { labelWidth: 90, name: 'Sheet C', description: 'Office' }
        };
        expect(sent).toMatchObject([request, request, request]);
    });

    it('saves no layout that cannot be printed, and says why', async () => {
        await showPresets(preset('A'));
        await choose('Sheet A - No description');
        await expect.element(button('Update preset')).toBeEnabled();

        options.layout.labelWidth = 20;

        for (const name of ['Save new preset', 'Update preset']) {
            await expect.element(button(name)).toBeDisabled();
            await expect
                .element(button(name))
                .toHaveAccessibleDescription(/Only printable labels.*Module width/);
        }
    });

    it('deletes a preset once confirmed, and keeps it when the server does not', async () => {
        const kept = preset('B', { codeType: 'qrcode', labelWidth: 40 });
        const props = await showPresets(preset('A'), kept);
        await choose('Sheet A - No description');
        const sent = answerRequests(
            'lost',
            apiRefusal(404, 'not_found'),
            Response.json({ success: true })
        );
        const confirmDelete = async (answer: string) => {
            await manager.getByRole('button', { name: 'Delete' }).first().click();
            const question = page.getByRole('dialog', { name: 'Confirm' });
            await expect.element(question).toMatchTextContent('Delete the preset "Sheet A"?');
            await question.getByRole('button', { name: answer }).click();
        };

        await button('Manage').click();
        await expect.element(manager).toMatchTextContent('A4 • 70 × 40 mm • Barcode');
        await expect.element(manager).toMatchTextContent('A4 • 40 × 40 mm • QR code');
        await confirmDelete('Cancel');
        expect(sent).toHaveLength(0);
        await confirmDelete('Delete');
        await expect.element(toast('Error deleting preset')).toBeVisible();
        await confirmDelete('Delete');
        await expect
            .element(toast('Failed to delete preset: This item no longer exists.'))
            .toBeVisible();
        expect(navigation.invalidate).not.toHaveBeenCalled();
        reloadWith(props, kept);
        await confirmDelete('Delete');

        await expect.element(toast('Preset deleted successfully')).toBeVisible();
        await expect.element(manager).not.toMatchTextContent('Sheet A');
        const request = { method: 'DELETE', url: '/api/admin/label-presets/A', body: undefined };
        expect(sent).toEqual([request, request, request]);
        await manager.getByRole('button', { name: 'Close' }).click();
        // It was the one applied
        await expect.element(choice).toHaveTextContent('Select a preset…');
        await expect.element(button('Update preset')).toBeDisabled();
    });

    it('applies a preset from the list of all of them', async () => {
        await showPresets(preset('A'));

        await button('Manage').click();
        await manager.getByRole('button', { name: 'Apply' }).click();

        await expect.element(toast('Applied preset: Sheet A')).toBeVisible();
        await expect.element(manager).not.toBeInTheDocument();
        await expect.element(choice).toHaveTextContent('Sheet A - No description');
        expect(options.layout.labelWidth).toBe(70);
    });

    it('says how to save a first preset', async () => {
        await showPresets();
        await expect.element(choice).not.toBeInTheDocument();

        await button('Manage').click();

        await expect.element(manager).toMatchTextContent('No presets saved yet.');
    });

    it.each([
        ['success', () => Response.json({ id: 'A', name: 'First' }), 'Saved preset: First'],
        [
            'refusal',
            () => apiRefusal(409, 'duplicate_name'),
            'Failed to save preset: An item with this name already exists.'
        ]
    ])(
        'tells a %s that comes once closed, and leaves the dialog opened since',
        async (_, late, told) => {
            await showPresets(preset('A'), preset('B'));
            const answer = Promise.withResolvers<Response>();
            const sent = answerRequests(
                answer.promise,
                Response.json({ id: 'B', name: 'Sheet B' })
            );
            const update = page.getByRole('dialog', { name: 'Update preset' });
            await choose('Sheet B - No description');
            await button('Save new preset').click();
            await field('Preset name').fill('First');
            await editor.getByRole('button', { name: 'Save new preset' }).click();
            await expect.poll(() => sent).toHaveLength(1);
            await editor.getByRole('button', { name: 'Cancel' }).click();
            await expect.element(editor).not.toBeInTheDocument();
            await button('Update preset').click();
            await field('Preset name').fill('Second');

            answer.resolve(late());
            await expect.element(toast(told)).toBeVisible();

            const send = update.getByRole('button', { name: 'Update preset' });
            await expect.element(send).toBeEnabled();
            await expect.element(field('Preset name')).toHaveValue('Second');
            await send.click();
            await expect.element(update).not.toBeInTheDocument();
            // Not the one saved late
            expect(sent[1]).toMatchObject({
                url: '/api/admin/label-presets/B',
                body: { name: 'Second' }
            });
        }
    );

    it('says which action was refused once its dialog is closed', async () => {
        await showPresets(preset('A'));
        const answer = Promise.withResolvers<Response>();
        const sent = answerRequests(answer.promise);
        const update = page.getByRole('dialog', { name: 'Update preset' });
        await choose('Sheet A - No description');
        await button('Update preset').click();
        await update.getByRole('button', { name: 'Update preset' }).click();
        await expect.poll(() => sent).toHaveLength(1);
        await update.getByRole('button', { name: 'Cancel' }).click();
        await expect.element(update).not.toBeInTheDocument();

        answer.resolve(apiRefusal(404, 'not_found'));

        await expect.element(toast('Update preset: This item no longer exists.')).toBeVisible();
    });
});
