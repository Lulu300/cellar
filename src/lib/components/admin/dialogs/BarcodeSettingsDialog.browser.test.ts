import { describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { show, toast } from '../../../../test/browser/render.svelte';
import { answerRequests, apiRefusal } from '../../../../test/browser/requests';
import { navigation } from '../../../../test/browser/sveltekit.svelte';
import BarcodeSettingsDialog from './BarcodeSettingsDialog.svelte';

const dialog = page.getByRole('dialog', { name: 'Barcode settings' });
const save = dialog.getByRole('button', { name: 'Save' });
const automatic = dialog.getByRole('checkbox', {
    name: 'Enable automatic barcode generation'
});
const prefix = dialog.getByLabelText('Barcode prefix (0-6 characters)');
const start = dialog.getByLabelText('Starting number');

async function showDialog() {
    const settings = { autoGeneration: true, prefix: 'CEL', startNumber: 1 };
    const onConflictInfo = vi.fn();
    const props = await show(BarcodeSettingsDialog, { open: true, settings, onConflictInfo });
    return { props, onConflictInfo };
}

describe('BarcodeSettingsDialog', () => {
    it('saves the settings, and passes on that codes start further than asked', async () => {
        const { props, onConflictInfo } = await showDialog();
        const conflictInfo = {
            hasConflict: true,
            requestedStart: 3,
            actualNext: 42,
            nextBarcode: 'CAVE000042'
        };
        const sent = answerRequests(Response.json({ conflictInfo }));

        await prefix.fill('CAVE');
        await start.fill('3');
        await save.click();

        await expect.element(toast('Barcode settings saved successfully')).toBeVisible();
        await expect.element(dialog).not.toBeInTheDocument();
        expect(props.open).toBe(false);
        expect(onConflictInfo).toHaveBeenCalledWith(conflictInfo);
        await expect.poll(() => navigation.invalidate).toHaveBeenCalledWith('app:admin-settings');
        expect(sent).toEqual([
            {
                method: 'PUT',
                url: '/api/admin/barcode-settings',
                body: { autoGeneration: true, prefix: 'CAVE', startNumber: 3 }
            }
        ]);
    });

    it('says why the settings were not saved, keeps them and saves them on a new try', async () => {
        const { onConflictInfo } = await showDialog();
        const answer = Promise.withResolvers<Response>();
        answerRequests(apiRefusal(422, 'invalid_barcode_prefix'), 'lost', answer.promise);
        await prefix.fill('CA E');
        await expect.element(prefix).toBeInvalid();

        await save.click();
        await expect.element(dialog.getByRole('alert')).toMatchTextContent('at most 6 letters');
        await expect.element(prefix).toHaveValue('CA E');
        await save.click();
        await expect
            .element(dialog.getByRole('alert'))
            .toMatchTextContent('The server could not be reached.');
        await save.click();
        await expect.element(save).toBeDisabled();
        await expect.element(dialog.getByRole('alert')).not.toBeInTheDocument();
        answer.resolve(Response.json({ conflictInfo: null }));

        await expect.element(dialog).not.toBeInTheDocument();
        expect(onConflictInfo).not.toHaveBeenCalled();
    });

    it('turns automatic barcodes off, and hides their prefix and number', async () => {
        await showDialog();
        const sent = answerRequests(Response.json({ conflictInfo: null }));

        await automatic.click();
        await expect.element(prefix).not.toBeInTheDocument();
        await expect.element(dialog).toMatchTextContent("you'll need to manually enter barcode");
        await save.click();

        await expect.element(dialog).not.toBeInTheDocument();
        expect(sent).toMatchObject([
            { body: { autoGeneration: false, prefix: 'CEL', startNumber: 1 } }
        ]);
    });

    it('starts from the saved settings each time it opens', async () => {
        const { props } = await showDialog();
        answerRequests('lost');
        await prefix.fill('CAVE');
        await save.click();
        await expect.element(dialog.getByRole('alert')).toBeVisible();
        await dialog.getByRole('button', { name: 'Cancel' }).click();
        await expect.element(dialog).not.toBeInTheDocument();

        props.open = true;

        await expect.element(prefix).toHaveValue('CEL');
        await expect.element(dialog.getByRole('alert')).not.toBeInTheDocument();
    });

    describe('closed before the answer to its save', () => {
        async function closeWhileSaving() {
            const { props } = await showDialog();
            const answer = Promise.withResolvers<Response>();
            const sent = answerRequests(answer.promise);
            await save.click();
            await expect.poll(() => sent).toHaveLength(1);
            await userEvent.keyboard('{Escape}');
            return { props, answer };
        }

        it.fails('BUG-40: says that the settings were not saved', async () => {
            const { answer } = await closeWhileSaving();

            answer.resolve(apiRefusal(422, 'invalid_barcode_prefix'));

            await expect
                .element(page.getByRole('alert'), { timeout: 500 })
                .toMatchTextContent('at most 6 letters');
        });

        // To remove if the fix keeps the dialog open until the answer, as BulkBarcodeDialog does.
        it.fails('BUG-40: stays open when it was opened again since', async () => {
            const { props, answer } = await closeWhileSaving();
            await expect.element(dialog).not.toBeInTheDocument();
            props.open = true;
            await expect.element(prefix).toBeVisible();

            answer.resolve(Response.json({ conflictInfo: null }));
            await expect.element(toast('Barcode settings saved successfully')).toBeVisible();

            expect(props.open).toBe(true);
        });
    });
});
