import { expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { show } from '../../../../test/browser/render.svelte';
import ImageCleanDialog from './ImageCleanDialog.svelte';

const dialog = page.getByRole('dialog', { name: 'Remove GPS positions' });

async function showDialog() {
    const onConfirm = vi.fn();
    const props = await show(ImageCleanDialog, { open: true, onConfirm });
    return { props, onConfirm };
}

it('cleans the photos once confirmed, and closes', async () => {
    const { props, onConfirm } = await showDialog();

    await expect.element(dialog).toMatchTextContent('This action cannot be undone');
    await dialog.getByRole('button', { name: 'Clean all photos' }).click();

    await expect.element(dialog).not.toBeInTheDocument();
    expect(props.open).toBe(false);
    expect(onConfirm).toHaveBeenCalledOnce();
});

it.each([
    ['Cancel', () => dialog.getByRole('button', { name: 'Cancel' }).click()],
    ['Escape', () => userEvent.keyboard('{Escape}')]
])('cleans nothing when closed with %s', async (_way, close) => {
    const { props, onConfirm } = await showDialog();

    await expect.element(dialog).toBeVisible();
    await close();

    await expect.element(dialog).not.toBeInTheDocument();
    expect(props.open).toBe(false);
    expect(onConfirm).not.toHaveBeenCalled();
});
