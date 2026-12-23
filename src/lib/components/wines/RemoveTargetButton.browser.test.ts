import { describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { CELLAR } from '#lib/shared/dependencies.js';
import { show, toast } from '../../../test/browser/render.svelte';
import { answerRequests, apiRefusal } from '../../../test/browser/requests';
import { navigation, page as appPage } from '../../../test/browser/sveltekit.svelte';
import RemoveTargetButton from './RemoveTargetButton.svelte';

const remove = page.getByRole('button', { name: 'Remove the target quantity of Clos du Test' });

const showButton = () =>
    show(RemoveTargetButton, {
        wine: { id: 'clos', name: 'Clos du Test' },
        onRemoved: vi.fn()
    });

const stored = () => Response.json({ name: 'Clos du Test', rating: 4, targetQuantity: 6 });

describe('RemoveTargetButton', () => {
    it('removes the target alone, then lets the page place the focus', async () => {
        const { onRemoved } = await showButton();
        const pending = Promise.withResolvers<Response>();
        const sent = answerRequests(stored(), pending.promise);

        await remove.click();
        await expect.element(remove).toBeDisabled();
        expect(onRemoved).not.toHaveBeenCalled();
        pending.resolve(Response.json({}));

        await expect
            .element(toast('Clos du Test: target quantity of 6 bottles removed'))
            .toBeVisible();
        await expect.poll(() => onRemoved).toHaveBeenCalledOnce();
        expect(navigation.invalidate).toHaveBeenCalledExactlyOnceWith(CELLAR);
        expect(sent).toEqual([
            { method: 'GET', url: '/api/definitions/clos', body: undefined },
            {
                method: 'PUT',
                url: '/api/definitions/clos',
                body: { name: 'Clos du Test', rating: 4, targetQuantity: null }
            }
        ]);
    });

    it('stays, with the focus, when the server refuses or cannot be reached, to try again', async () => {
        const { onRemoved } = await showButton();
        const pending = Promise.withResolvers<Response>();
        answerRequests('lost', stored(), pending.promise, stored(), Response.json({}));

        await remove.click();
        await expect.element(toast(/server could not be reached/)).toBeVisible();
        await expect.element(remove).toBeEnabled();
        await expect.element(remove).toHaveFocus();
        await userEvent.keyboard('{Enter}');
        // The browser takes the focus from a button disabled for a frame.
        await expect.element(remove).not.toHaveFocus();
        pending.resolve(apiRefusal(503, 'writes_held'));
        await expect.element(toast(/A restore, an import or a wipe is in progress/)).toBeVisible();
        await expect.element(remove).toHaveFocus();
        expect(onRemoved).not.toHaveBeenCalled();
        await userEvent.keyboard('{Enter}');

        await expect.poll(() => onRemoved).toHaveBeenCalledOnce();
    });

    it('asks a visitor to log in', async () => {
        appPage.data = { ...appPage.data, authenticated: false };
        const { onRemoved } = await showButton();
        const sent = answerRequests();

        await remove.click();

        await expect.element(toast('Please log in to remove a target quantity')).toBeVisible();
        await expect.element(remove).toBeEnabled();
        expect(onRemoved).not.toHaveBeenCalled();
        expect(sent).toEqual([]);
    });
});
