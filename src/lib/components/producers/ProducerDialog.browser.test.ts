import { expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { show, toast } from '../../../test/browser/render.svelte';
import ProducerDialog from './ProducerDialog.svelte';

// The form is a chunk of its own, loaded when the dialog first opens.
vi.mock('./ProducerForm.svelte', () => {
    throw new TypeError('Failed to fetch dynamically imported module');
});

it('closes with an error when its form cannot be loaded, rather than stay empty', async () => {
    const props = await show(ProducerDialog, { open: false, onSaved: () => {} });

    props.open = true;

    await expect.element(toast(/Something went wrong/)).toBeVisible();
    await expect.element(page.getByRole('dialog')).not.toBeInTheDocument();
    expect(props.open).toBe(false);
});
