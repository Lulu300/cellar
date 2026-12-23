import { describe, expect, it } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { WISHLIST } from '#lib/shared/dependencies.js';
import { show, toast } from '../../../test/browser/render.svelte';
import { answerRequests, apiRefusal } from '../../../test/browser/requests';
import { navigation, page as appPage } from '../../../test/browser/sveltekit.svelte';
import WishButton from './WishButton.svelte';

const bookmark = page.getByRole('button', { name: 'Wishlist' });

function wish(wishedWines: Record<string, string>) {
    appPage.data = { ...appPage.data, wishedWines };
}

const added = () => Response.json({ id: 'wish' }, { status: 201 });
const removed = () => new Response(null, { status: 204 });

describe('WishButton', () => {
    it('puts the wine on the wishlist, then takes it off', async () => {
        await show(WishButton, { wineId: 'clos' });
        const pending = Promise.withResolvers<Response>();
        const sent = answerRequests(pending.promise, removed());
        navigation.invalidate.mockImplementationOnce(async () => wish({ clos: 'wish/1' }));

        await expect.element(bookmark).toHaveAttribute('aria-pressed', 'false');
        await bookmark.click();
        await expect.element(bookmark).toBeDisabled();
        pending.resolve(added());
        await expect.element(toast('Added to the wishlist')).toBeVisible();
        await expect.element(bookmark).toHaveAttribute('aria-pressed', 'true');
        await bookmark.click();

        await expect.element(toast('Removed from the wishlist')).toBeVisible();
        expect(navigation.invalidate.mock.calls).toEqual([[WISHLIST], [WISHLIST]]);
        expect(sent).toEqual([
            { method: 'POST', url: '/api/wishes', body: { definitionId: 'clos' } },
            { method: 'DELETE', url: '/api/wishes/wish%2F1', body: undefined }
        ]);
    });

    it('stays as it was when the server refuses or cannot be reached, and works again', async () => {
        await show(WishButton, { wineId: 'clos' });
        answerRequests(apiRefusal(503, 'writes_held'), 'lost', added());

        await bookmark.click();
        await expect.element(toast(/A restore, an import or a wipe is in progress/)).toBeVisible();
        await bookmark.click();
        await expect.element(toast(/server could not be reached/)).toBeVisible();
        await expect.element(bookmark).toHaveAttribute('aria-pressed', 'false');
        await bookmark.click();

        await expect.element(toast('Added to the wishlist')).toBeVisible();
    });

    // BUG-55 (#80): the toast says why, but the bookmark still shows the old state.
    it.fails.for([
        ['added', {}, 409, 'duplicate_wish', /already on your wishlist/],
        ['removed', { clos: 'wish' }, 404, 'not_found', /This item no longer exists/]
    ] as const)('reloads the wishlist when the wine was %s elsewhere', async (test) => {
        const [, wishedWines, status, code, message] = test;
        wish(wishedWines);
        await show(WishButton, { wineId: 'clos' });
        answerRequests(apiRefusal(status, code));

        await bookmark.click();
        await expect.element(toast(message)).toBeVisible();

        expect(navigation.invalidate).toHaveBeenCalledExactlyOnceWith(WISHLIST);
    });

    // BUG-52: the browser takes the focus from the button disabled during the request, and nothing
    // gives it back.
    it.fails('keeps the keyboard focus after a press', async () => {
        await show(WishButton, { wineId: 'clos' });
        const pending = Promise.withResolvers<Response>();
        answerRequests(pending.promise);

        (bookmark.element() as HTMLElement).focus();
        await userEvent.keyboard('{Enter}');
        await expect.element(bookmark).not.toHaveFocus();
        pending.resolve(added());
        await expect.element(toast('Added to the wishlist')).toBeVisible();
        await expect.element(bookmark).toBeEnabled();

        await expect.element(bookmark, { timeout: 500 }).toHaveFocus();
    });
});
