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

    it.for([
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

    it.for([
        ['a success', added, 'Added to the wishlist'],
        [
            'a refusal',
            () => apiRefusal(503, 'writes_held'),
            /A restore, an import or a wipe is in progress/
        ]
    ] as const)('keeps the keyboard focus after %s', async ([, answer, message]) => {
        await show(WishButton, { wineId: 'clos' });
        const pending = Promise.withResolvers<Response>();
        answerRequests(pending.promise);

        (bookmark.element() as HTMLElement).focus();
        await userEvent.keyboard('{Enter}');
        // The browser takes the focus from a button disabled for a frame.
        await expect.element(bookmark).not.toHaveFocus();
        pending.resolve(answer());

        await expect.element(toast(message)).toBeVisible();
        await expect.element(bookmark).toHaveFocus();
    });

    it('leaves the focus where the user put it meanwhile', async () => {
        await show(WishButton, { wineId: 'clos' });
        await show(WishButton, { wineId: 'barolo' });
        const pending = Promise.withResolvers<Response>();
        answerRequests(pending.promise);

        await bookmark.first().click();
        await expect.element(bookmark.first()).not.toHaveFocus();
        (bookmark.last().element() as HTMLElement).focus();
        pending.resolve(added());
        await expect.element(bookmark.first()).toBeEnabled();
        await new Promise(requestAnimationFrame);

        await expect.element(bookmark.last()).toHaveFocus();
    });
});
