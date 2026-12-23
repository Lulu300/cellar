import { expect } from '@playwright/test';
import { expectAccessible } from './accessibility.js';
import { addWine, logIn, openFromMenu } from './helpers.js';
import { test } from './test.js';

test('consume a bottle with a note from the wine page, then find it in the history', async ({
    page
}) => {
    await logIn(page);
    await addWine(page, 'Clos Consumed', 2);

    await page.getByRole('heading', { name: 'Clos Consumed' }).click();
    await expect(page.getByText('2 bottles in stock')).toBeVisible();

    // The wishlist alone reloads after a press on the bookmark: no data of the page, nor the
    // reference lists. The menu counts the wish.
    const reloads: string[] = [];
    page.on('request', (request) => {
        const { pathname, searchParams } = new URL(request.url());
        if (pathname === '/references') reloads.push(pathname);
        if (pathname.endsWith('/__data.json')) {
            reloads.push(`nodes ${searchParams.get('x-sveltekit-invalidated')}`);
        }
    });
    const bookmark = page.getByRole('button', { name: 'Wishlist', exact: true });
    const purchases = page
        .getByRole('navigation', { name: 'Menu' })
        .getByRole('link', { name: /^Purchases/ });
    await expect(bookmark).toHaveAttribute('aria-pressed', 'false');
    await bookmark.click();
    await expect(bookmark).toHaveAttribute('aria-pressed', 'true');
    await expect(purchases).toHaveAccessibleName('Purchases 1 wish');
    await bookmark.click();
    await expect(bookmark).toHaveAttribute('aria-pressed', 'false');
    await expect(purchases).toHaveAccessibleName('Purchases');
    expect(reloads).toEqual(['nodes 10', 'nodes 10']);

    // Someone else adds a producer meanwhile: the next change of the stock brings it to the forms.
    await expect(
        await page.request.post('/api/producers', {
            headers: { Origin: new URL(page.url()).origin },
            data: { name: 'Domaine Ailleurs' }
        })
    ).toBeOK();
    reloads.length = 0;
    await page.getByRole('button', { name: 'Available', exact: true }).first().click();
    const dialog = page.getByRole('dialog', { name: 'Change the status of 1 bottle' });
    await expect(dialog.getByLabel('Change status to:')).toHaveText('Consumed');
    await dialog.getByLabel('Notes (optional)').fill('Shared with friends');
    await expectAccessible(page);
    await dialog.getByRole('button', { name: 'Confirm' }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByText('1 bottle in stock')).toBeVisible();
    await expect(page.getByText('Consumed bottles (1)')).toBeVisible();
    await expectAccessible(page);
    expect(reloads).toEqual(['nodes 11', '/references']);
    await page.getByRole('button', { name: 'Edit wine' }).click();
    const wineDialog = page.getByRole('dialog', { name: 'Edit wine' });
    await wineDialog.getByPlaceholder('Search a producer').fill('Ailleurs');
    await expect(page.getByRole('option', { name: 'Domaine Ailleurs' })).toBeVisible();
    await expectAccessible(page);
    await page.keyboard.press('Escape');
    await wineDialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(wineDialog).toBeHidden();

    await openFromMenu(page, 'Cellar', 'History');
    // The history lists every bottle: the one still available has no note.
    const consumed = page
        .getByRole('row')
        .filter({ hasText: 'Clos Consumed' })
        .filter({ hasText: 'Shared with friends' });
    await expect(consumed).toHaveCount(1);
    await expect(consumed.getByRole('cell', { name: 'Consumed', exact: true })).toBeVisible();
    await expectAccessible(page);
});
