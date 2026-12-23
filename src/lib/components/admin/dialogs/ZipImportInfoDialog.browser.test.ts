import { expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { show } from '../../../../test/browser/render.svelte';
import ZipImportInfoDialog from './ZipImportInfoDialog.svelte';

const dialog = page.getByRole('dialog', { name: 'Import images from ZIP' });

it.each([
    ['goes on to the choice of the file', 'Choose ZIP file', 1],
    ['chooses no file once cancelled', 'Cancel', 0]
])('%s', async (_behaviour, button, times) => {
    const onProceedWithImport = vi.fn();
    const props = await show(ZipImportInfoDialog, { open: true, onProceedWithImport });

    await dialog.getByRole('button', { name: button }).click();

    await expect.element(dialog).not.toBeInTheDocument();
    expect(props.open).toBe(false);
    expect(onProceedWithImport).toHaveBeenCalledTimes(times);
});

it('shows the column to fill as code, not as markup', async () => {
    await show(ZipImportInfoDialog, { open: true, onProceedWithImport: () => {} });

    await expect.element(dialog.getByRole('code').first()).toHaveTextContent('imageName');
    await expect.element(dialog).not.toMatchTextContent(/<|\{/);
});
