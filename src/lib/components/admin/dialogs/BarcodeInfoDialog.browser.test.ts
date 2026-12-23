import { expect, it } from 'vitest';
import { page } from 'vitest/browser';
import { show } from '../../../../test/browser/render.svelte';
import BarcodeInfoDialog from './BarcodeInfoDialog.svelte';

it('says from which code the numbers go on, and why not from the one asked', async () => {
    const props = await show(BarcodeInfoDialog, {
        open: true,
        barcodeInfoData: {
            hasConflict: true,
            requestedStart: 3,
            actualNext: 42,
            nextBarcode: 'CEL0000042'
        }
    });
    const dialog = page.getByRole('dialog', { name: 'Next barcode information' });

    await expect.element(dialog).toMatchTextContent('Next barcode: CEL0000042');
    await expect
        .element(dialog)
        .toMatchTextContent(/already used with this prefix is 41.*your start number \(3\)/);
    await dialog.getByRole('button', { name: 'Close' }).first().click();

    await expect.element(dialog).not.toBeInTheDocument();
    expect(props.open).toBe(false);
});
