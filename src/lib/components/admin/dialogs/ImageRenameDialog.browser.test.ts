import { describe, expect, it } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { ADMIN_IMAGES } from '#lib/shared/dependencies.js';
import { show, toast } from '../../../../test/browser/render.svelte';
import { answerRequests, apiRefusal } from '../../../../test/browser/requests';
import { navigation } from '../../../../test/browser/sveltekit.svelte';
import ImageRenameDialog from './ImageRenameDialog.svelte';

const dialog = page.getByRole('dialog', { name: 'Rename image' });
const name = dialog.getByRole('textbox', { name: 'New name' });
const rename = dialog.getByRole('button', { name: 'Rename' });

const showDialog = () =>
    show(ImageRenameDialog, { open: true, image: { id: 'label', filename: 'label.jpg' } });

/** What the server answers: the image, with the wines that use it. */
const renamed = (...wines: string[]) => Response.json({ wines: wines.map((id) => ({ id })) });

describe('ImageRenameDialog', () => {
    it('sends the new name once, without the spaces around it, then closes and reloads the images', async () => {
        const props = await showDialog();
        const answer = Promise.withResolvers<Response>();
        const sent = answerRequests(answer.promise);

        await name.fill('  clos.jpg ');
        await userEvent.keyboard('{Enter}');
        await expect.element(rename).toBeDisabled();
        await userEvent.keyboard('{Enter}');
        answer.resolve(renamed());

        await expect.element(toast('Image renamed successfully')).toBeVisible();
        await expect.element(dialog).not.toBeInTheDocument();
        expect(props.open).toBe(false);
        expect(navigation.invalidate).toHaveBeenCalledExactlyOnceWith(ADMIN_IMAGES);
        expect(sent).toEqual([
            {
                method: 'PUT',
                url: '/api/admin/images',
                body: { imageId: 'label', newFilename: 'clos.jpg' }
            }
        ]);
    });

    it('keeps the name typed when the server refuses it or cannot be reached, to try again', async () => {
        await showDialog();
        answerRequests(
            apiRefusal(400, 'invalid_file_name', { kind: 'image' }),
            'lost',
            renamed('first', 'second')
        );

        await name.fill('clos');
        await rename.click();
        await expect.element(toast(/Enter a file name of 255 characters at most/)).toBeVisible();
        await expect.element(name).toHaveValue('clos');
        await rename.click();
        await expect.element(toast(/server could not be reached/)).toBeVisible();
        await expect.element(name).toHaveValue('clos');
        expect(navigation.invalidate).not.toHaveBeenCalled();
        await rename.click();

        await expect.element(toast('Image renamed (used by 2 wines)')).toBeVisible();
        await expect.element(dialog).not.toBeInTheDocument();
    });

    it('waits for another name than the current one, and says so', async () => {
        await showDialog();
        const hint = 'Enter a name other than the current one to rename the image.';

        await expect.element(name).toHaveValue('label.jpg');
        await expect.element(rename).toBeDisabled();
        await expect.element(rename).toHaveAccessibleDescription(hint);
        await name.fill('  ');
        await expect.element(rename).toBeDisabled();
        await name.fill('clos.jpg');
        await expect.element(rename).toBeEnabled();
        await expect.element(dialog).not.toMatchTextContent(hint);
    });

    it('forgets the name typed once cancelled', async () => {
        const props = await showDialog();

        await name.fill('clos.jpg');
        await dialog.getByRole('button', { name: 'Cancel' }).click();
        await expect.element(dialog).not.toBeInTheDocument();
        props.open = true;

        await expect.element(name).toHaveValue('label.jpg');
    });

    it.each([
        ['success', renamed(), 'Image renamed successfully'],
        ['refusal', apiRefusal(500, 'internal_error'), /^\s*label\.jpg: Something went wrong/]
    ])(
        'tells a %s that comes once cancelled, and leaves the dialog opened since for another image',
        async (_, late, told) => {
            const props = await showDialog();
            const answer = Promise.withResolvers<Response>();
            answerRequests(answer.promise);

            await name.fill('clos.jpg');
            await rename.click();
            await dialog.getByRole('button', { name: 'Cancel' }).click();
            await expect.element(dialog).not.toBeInTheDocument();
            props.image = { id: 'cork', filename: 'cork.jpg' };
            props.open = true;
            await name.fill('bouchon.jpg');
            answer.resolve(late);

            await expect.element(toast(told)).toBeVisible();
            await expect.element(rename).toBeEnabled();
            expect(props.open).toBe(true);
            await expect.element(name).toHaveValue('bouchon.jpg');
        }
    );
});
