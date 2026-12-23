import { expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { show, toast } from '../../../test/browser/render.svelte';
import WineBottleDialog from './WineBottleDialog.svelte';

// In a file of its own: the dialog loads the code of its form once, and keeps it.
vi.mock('#lib/components/forms/WineBottleForm.svelte', () => {
    throw new Error('Failed to fetch dynamically imported module');
});

it('says that the code of its form could not be loaded, and closes', async () => {
    const props = await show(WineBottleDialog, { open: true, onSaved: () => {} });

    await expect.element(toast(/Something went wrong/)).toBeVisible();
    await expect.element(page.getByRole('dialog')).not.toBeInTheDocument();
    expect(props.open).toBe(false);
});
