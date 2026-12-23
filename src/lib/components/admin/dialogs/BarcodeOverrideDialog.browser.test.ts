import { expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { show } from '../../../../test/browser/render.svelte';
import BarcodeOverrideDialog from './BarcodeOverrideDialog.svelte';

const dialog = page.getByRole('dialog', { name: 'Barcodes of the imported bottles' });
const keep = dialog.getByRole('radio', { name: /^Keep existing barcodes/ });
const override = dialog.getByRole('radio', { name: /^Override all barcodes/ });
const button = (name: string) => dialog.getByRole('button', { name });

it('keeps the barcodes of the file unless told otherwise, each time it opens', async () => {
    const onConfirm = vi.fn(async () => {});
    const props = await show(BarcodeOverrideDialog, { open: true, onConfirm });

    await expect.element(keep).toBeChecked();
    await override.click();
    await button('Continue').click();
    await expect.element(dialog).not.toBeInTheDocument();
    expect(onConfirm.mock.calls).toEqual([[true]]);

    props.open = true;
    await expect.element(keep).toBeChecked();
    await button('Continue').click();
    await expect.poll(() => onConfirm.mock.calls).toEqual([[true], [false]]);
});

it('imports nothing once cancelled', async () => {
    const onConfirm = vi.fn(async () => {});
    const props = await show(BarcodeOverrideDialog, { open: true, onConfirm });

    await button('Cancel').click();

    await expect.element(dialog).not.toBeInTheDocument();
    expect(props.open).toBe(false);
    expect(onConfirm).not.toHaveBeenCalled();
});
