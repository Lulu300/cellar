import { expect, it } from 'vitest';
import { page } from 'vitest/browser';
import { show, toast } from '../../../../test/browser/render.svelte';
import { answerRequests, apiRefusal } from '../../../../test/browser/requests';
import { navigation } from '../../../../test/browser/sveltekit.svelte';
import ImageDeleteDialog from './ImageDeleteDialog.svelte';

it('stays open when the network is lost, and names the wines of the image before it removes it from them', async () => {
    const props = await show(ImageDeleteDialog, {
        open: true,
        imagesToDelete: ['label'],
        images: [{ id: 'label', filename: 'label.jpg' }]
    });
    const wine = { id: 'wine', name: 'Clos du Test', producer: null };
    const image = { id: 'label', filename: 'label.jpg', wines: [wine], producers: [], wishes: [] };
    const sent = answerRequests(
        'lost',
        apiRefusal(409, 'in_use', { inUse: [image] }),
        Response.json({ success: true })
    );
    const dialog = page.getByRole('dialog', { name: 'Delete image' });
    const remove = dialog.getByRole('button', { name: 'Delete image' });

    await remove.click();
    await expect.element(toast(/server could not be reached/i)).toBeVisible();
    await remove.click();
    await expect.element(dialog).toMatchTextContent('label.jpg: Clos du Test');
    expect(navigation.invalidate).not.toHaveBeenCalled();
    await dialog.getByRole('button', { name: 'Delete anyway' }).click();

    await expect.element(dialog).not.toBeInTheDocument();
    expect(props.open).toBe(false);
    const request = { method: 'DELETE', url: '/api/admin/images' };
    expect(sent).toEqual([
        { ...request, body: { imageIds: ['label'], force: false } },
        { ...request, body: { imageIds: ['label'], force: false } },
        { ...request, body: { imageIds: ['label'], force: true } }
    ]);
});
