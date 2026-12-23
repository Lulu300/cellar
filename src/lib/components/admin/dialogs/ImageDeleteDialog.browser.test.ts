import { expect, it } from 'vitest';
import { page } from 'vitest/browser';
import { ADMIN_IMAGES } from '#lib/shared/dependencies.js';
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
    await expect.element(toast('1 image deleted; 1 wine no longer has an image')).toBeVisible();
    expect(navigation.invalidate).toHaveBeenCalledExactlyOnceWith(ADMIN_IMAGES);
    const request = { method: 'DELETE', url: '/api/admin/images' };
    expect(sent).toEqual([
        { ...request, body: { imageIds: ['label'], force: false } },
        { ...request, body: { imageIds: ['label'], force: false } },
        { ...request, body: { imageIds: ['label'], force: true } }
    ]);
});

it('asks again for other images when the wines of the first ones come late', async () => {
    const props = await show(ImageDeleteDialog, {
        open: true,
        imagesToDelete: ['label'],
        images: [
            { id: 'label', filename: 'label.jpg' },
            { id: 'cork', filename: 'cork.jpg' }
        ]
    });
    const late = Promise.withResolvers<Response>();
    const sent = answerRequests(late.promise, Response.json({ success: true }));
    const dialog = page.getByRole('dialog', { name: 'Delete image' });
    const remove = dialog.getByRole('button', { name: 'Delete image' });

    await remove.click();
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect.element(dialog).not.toBeInTheDocument();
    props.imagesToDelete = ['cork'];
    props.open = true;
    await expect.element(remove).toBeDisabled();
    const wine = { id: 'wine', name: 'Clos du Test', producer: null };
    const image = { id: 'label', filename: 'label.jpg', wines: [wine], producers: [], wishes: [] };
    late.resolve(apiRefusal(409, 'in_use', { inUse: [image] }));

    await expect.element(toast('Nothing was deleted: 1 image is still in use.')).toBeVisible();
    // Not "Delete anyway"
    await expect.element(remove).toBeEnabled();
    await expect.element(dialog).toMatchTextContent('cork.jpg');
    await remove.click();
    await expect.element(toast('1 image deleted')).toBeVisible();
    expect(sent[1].body).toEqual({ imageIds: ['cork'], force: false });
});

it.each([
    ['success', Response.json({ success: true }), '1 image deleted'],
    ['refusal', apiRefusal(500, 'internal_error'), /^\s*Delete images: Something went wrong/]
])(
    'tells a %s that comes once closed, and leaves the dialog opened since',
    async (_, late, told) => {
        const props = await show(ImageDeleteDialog, {
            open: true,
            imagesToDelete: ['label'],
            images: [{ id: 'label', filename: 'label.jpg' }]
        });
        const answer = Promise.withResolvers<Response>();
        answerRequests(answer.promise);
        const dialog = page.getByRole('dialog', { name: 'Delete image' });
        const remove = dialog.getByRole('button', { name: 'Delete image' });

        await remove.click();
        await dialog.getByRole('button', { name: 'Cancel' }).click();
        await expect.element(dialog).not.toBeInTheDocument();
        // The same images again
        props.open = true;
        await expect.element(dialog).toBeVisible();
        answer.resolve(late);

        await expect.element(toast(told)).toBeVisible();
        await expect.element(remove).toBeEnabled();
        expect(props.open).toBe(true);
    }
);
