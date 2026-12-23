import { expect, type Page } from '@playwright/test';
import { expectAccessible } from './accessibility.js';
import { addWine, logIn, logInAgain, openFromMenu } from './helpers.js';
import { test } from './test.js';

/** The status that /mcp answers to an assistant that sends `token`. */
async function mcpStatus(page: Page, token: string) {
    const response = await page.request.post('/mcp', {
        headers: {
            Authorization: `Bearer ${token}`,
            Accept: 'application/json, text/event-stream',
            'MCP-Protocol-Version': '2025-06-18'
        },
        data: { jsonrpc: '2.0', id: 1, method: 'tools/list' }
    });
    return response.status();
}

test('back up, wipe the cellar, then restore the backup from the list', async ({ page }) => {
    await logIn(page);
    await addWine(page, 'Domaine Saved', 1);
    const wine = page.getByRole('heading', { name: 'Domaine Saved' });

    await openFromMenu(page, 'Settings', 'Admin');
    // The barcode settings: saved from their dialog, which closes, and shown on the page.
    await page.getByRole('link', { name: 'Settings', exact: true }).click();
    await page.getByRole('button', { name: 'Change barcode settings' }).click();
    const barcodeSettings = page.getByRole('dialog', { name: 'Barcode settings' });
    await barcodeSettings.getByLabel('Barcode prefix (0-6 characters)').fill('E2E');
    await barcodeSettings.getByRole('button', { name: 'Save' }).click();
    await expect(barcodeSettings).toBeHidden();
    await expect(page.getByText('Generated automatically, prefix E2E')).toBeVisible();

    // A token for an assistant, from its dialog, then its rights, from the list.
    await page.getByRole('button', { name: 'Create a token' }).click();
    const newToken = page.getByRole('dialog', { name: 'Create a token' });
    await expectAccessible(page);
    await newToken.getByLabel('Token name').fill('Journey');
    await newToken.getByRole('button', { name: 'Create a token' }).click();
    await expect(newToken).toBeHidden();
    await expect(page.getByRole('button', { name: 'Copy' })).toBeFocused();
    const token = (
        await page
            .locator('code')
            .filter({ hasText: /^\s*[\w-]{43}\s*$/ })
            .innerText()
    ).trim();
    const listed = page.getByRole('listitem').filter({ hasText: 'Journey' });
    await expect(listed).toContainText('Read only');
    await expect(listed).toContainText(`…${token.slice(-4)}`);
    await expect(listed).toContainText('Never used');
    await expectAccessible(page);
    await page.getByRole('button', { name: 'Edit the token Journey' }).click();
    const editToken = page.getByRole('dialog', { name: 'Edit the token' });
    await editToken.getByLabel('Allow changes').check();
    await expectAccessible(page);
    await editToken.getByRole('button', { name: 'Save' }).click();
    await expect(listed).toContainText('Read and write');
    await expect(page.getByRole('button', { name: 'Edit the token Journey' })).toBeFocused();
    expect(await mcpStatus(page, token)).toBe(200);
    // Another one, revoked once the backup holds it.
    const headers = { Origin: new URL(page.url()).origin };
    const lost = await (
        await page.request.post('/api/admin/mcp-tokens', { headers, data: { name: 'Lost phone' } })
    ).json();
    expect(await mcpStatus(page, lost.token)).toBe(200);

    await page.getByRole('link', { name: 'Backups' }).click();
    // The dialog of the automatic backups says why the server refuses a setting, and starts from
    // the saved settings again once it is cancelled.
    const openBackupSettings = page.getByRole('button', { name: 'Automatic backup settings' });
    await openBackupSettings.click();
    const backupSettings = page.getByRole('dialog', { name: 'Automatic backup settings' });
    const interval = backupSettings.getByLabel('Backup interval (hours)');
    await interval.fill('500');
    await backupSettings.getByRole('button', { name: 'Save' }).click();
    await expect(backupSettings.getByRole('alert')).toBeVisible();
    await backupSettings.getByRole('button', { name: 'Cancel' }).click();
    await expect(backupSettings).toBeHidden();
    await openBackupSettings.click();
    await expect(interval).toHaveValue('24');
    await expect(backupSettings.getByRole('alert')).toBeHidden();
    await backupSettings.getByRole('button', { name: 'Save' }).click();
    await expect(backupSettings).toBeHidden();
    await expect(page.getByText('Backup settings saved successfully')).toBeVisible();

    await page.getByRole('button', { name: 'Full backup', exact: true }).click();
    const backupDialog = page.getByRole('dialog', { name: 'Full backup' });
    await backupDialog.getByLabel('Custom filename (optional)').fill('e2e-journey');
    await backupDialog.getByRole('button', { name: 'Create backup' }).click();
    const backup = page.getByRole('listitem').filter({ hasText: 'e2e-journey' });
    await expect(backup).toBeVisible();
    await expect(
        await page.request.delete(`/api/admin/mcp-tokens/${lost.id}`, { headers })
    ).toBeOK();

    // The kind filter of the list, chosen from the keyboard: the exports alone hide the backup.
    const manualList = page
        .locator('section')
        .filter({ has: page.getByRole('heading', { name: 'Manual backups and exports' }) });
    const kind = manualList.getByRole('combobox', { name: 'Show:' });
    await kind.focus();
    await kind.press('Enter');
    await expect(page.getByRole('option', { name: 'All (1)' })).toHaveAttribute('data-highlighted');
    await expectAccessible(page);
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowDown');
    await expect(page.getByRole('option', { name: 'Full export (0)' })).toHaveAttribute(
        'data-highlighted'
    );
    await page.keyboard.press('Enter');
    await expect(backup).toBeHidden();
    await expect(manualList.getByText('None of this kind.')).toBeVisible();
    // A typed letter chooses on the closed list, as on a native select.
    await kind.press('a');
    await expect(kind).toHaveText('All (1)');
    await expect(backup).toBeVisible();
    // Tab passes over a list, closed or open, without choosing: here "Tab", one of the CSV
    // delimiters (BUG-23).
    await page.getByRole('button', { name: 'CSV export', exact: true }).click();
    const csvExportDialog = page.getByRole('dialog', { name: 'CSV export' });
    const delimiter = csvExportDialog.getByRole('combobox', { name: 'Delimiter' });
    await delimiter.focus();
    await delimiter.press('Tab');
    await expect(delimiter).not.toBeFocused();
    await expect(delimiter).toHaveText(',');
    await delimiter.focus();
    await delimiter.press('Enter');
    await expect(delimiter).toHaveAttribute('aria-expanded', 'true');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Tab');
    await expect(delimiter).toHaveAttribute('aria-expanded', 'false');
    await expect(delimiter).toHaveText(',');
    // On a small phone the dialog scrolls inside, and its title and buttons stay on the screen
    // (UI-21).
    const viewport = page.viewportSize();
    await page.setViewportSize({ width: 375, height: 667 });
    await expect(csvExportDialog.getByRole('heading', { name: 'CSV export' })).toBeInViewport({
        ratio: 1
    });
    await expect(csvExportDialog.getByRole('button', { name: 'Export CSV files' })).toBeInViewport({
        ratio: 1
    });
    if (viewport) await page.setViewportSize(viewport);
    await csvExportDialog.getByRole('button', { name: 'Cancel' }).click();

    // A CSV import is checked first (FEAT-08). Its region of a country typed « Frannce » takes the
    // close name the review offers, the region of a country the cellar lacks is ignored, and the
    // ignored row downloads once the import is done; the next import is offered the same answer.
    const importRegions = async (csv: string) => {
        await page.getByRole('button', { name: 'CSV import', exact: true }).click();
        const dialog = page.getByRole('dialog', { name: 'CSV import' });
        await dialog.locator('input[type=file]').setInputFiles({
            name: 'regions.csv',
            mimeType: 'text/csv',
            buffer: Buffer.from(`name,countryName\n${csv}`)
        });
        await dialog.getByRole('button', { name: 'Check the file' }).click();
        return page.getByRole('dialog', { name: 'Review the import' });
    };
    let review = await importRegions('E2E Valley,Frannce\nE2E Lake,Atlantis\n');
    const typo = review.getByRole('article').filter({ hasText: 'Frannce' });
    await expect(review.getByRole('button', { name: 'Import', exact: true })).toBeDisabled();
    await typo.getByLabel('Take a value of the cellar').check();
    await typo.getByRole('button', { name: 'France', exact: true }).click();
    await expect(typo.getByText('Settled')).toBeVisible();
    await expectAccessible(page);
    await review.getByRole('button', { name: 'Ignore the rows left' }).click();
    await expect(review.getByText(/Every row is settled/)).toBeVisible();
    await review.getByRole('button', { name: 'Import', exact: true }).click();
    const imported = page.getByRole('dialog', { name: 'Import finished' });
    await expect(imported.getByRole('tab', { name: /^1\s*Imported$/ })).toBeVisible();
    await expectAccessible(page);
    const [download] = await Promise.all([
        page.waitForEvent('download'),
        imported.getByRole('button', { name: 'Download the ignored rows' }).click()
    ]);
    expect(download.suggestedFilename()).toBe('regions-ignored.csv');
    const ignored = await download.createReadStream().then(async (stream) => {
        let text = '';
        for await (const chunk of stream) text += chunk;
        return text;
    });
    expect(ignored).toMatch(/^name,countryName,reason\nE2E Lake,Atlantis,/);
    await imported.getByRole('button', { name: 'Close' }).last().click();
    await expect(imported).toBeHidden();
    review = await importRegions('E2E Hills,Frannce\n');
    await expect(review.getByText('Pre-filled from your previous imports')).toBeVisible();
    await review.getByRole('button', { name: 'Cancel' }).click();

    // The session ends, as by a logout in another tab, while the browser downloads the backup that
    // the wipe made first: the login dialog opens over the page and keeps saying why (BUG-24).
    await page.route(
        '**/api/admin/download-backup?filename=cellar-backup-pre-reset-*',
        async (route) => {
            await page.request.delete('/api/session', {
                headers: { Origin: new URL(page.url()).origin }
            });
            await route.continue();
        },
        { times: 1 }
    );
    await page.getByRole('button', { name: 'Wipe all data' }).click();
    const wipeDialog = page.getByRole('dialog', { name: 'Complete database wipe' });
    await wipeDialog.getByRole('button', { name: 'Wipe all data' }).click();
    await expect(wipeDialog).toBeHidden();
    await expect(
        page.getByText(/could not download it because your session has expired/)
    ).toBeVisible();
    // Once the wipe has done all it does, which once included reloading the page: that left it for
    // /wines?login, and the dialog without its notice.
    await expect(page.getByRole('button', { name: 'Full backup', exact: true })).toBeEnabled();
    await expect(page).toHaveURL(/\/admin\/backups$/);
    await expect(
        page
            .getByRole('dialog', { name: 'Access code required' })
            .getByText('Your session has expired. Please log in again.')
    ).toBeVisible();
    await expectAccessible(page);
    await logInAgain(page);
    // The toasts of the wipe cover the pages of the menu for a few seconds, not the name of the
    // section, which opens its first page.
    const cellar = page.getByRole('navigation', { name: 'Menu' }).getByRole('link', {
        name: 'Cellar',
        exact: true
    });
    await cellar.click();
    await expect(page.getByRole('heading', { name: 'Your cellar is empty' })).toBeVisible();
    // Dismiss the persistent backup warning, which covers the top-right button.
    await page
        .getByRole('alert')
        .filter({ hasText: 'previous data' })
        .getByRole('button', { name: 'Close notification' })
        .click();
    await page.getByRole('button', { name: 'Add bottle', exact: true }).click();
    const firstWine = page.getByRole('dialog', { name: 'Add wine' });
    await expect(firstWine.getByRole('button', { name: 'Save & add bottle' })).toBeVisible();
    await expect(firstWine.getByRole('button', { name: 'Save wine' })).toHaveCount(0);
    await firstWine.getByRole('button', { name: 'Cancel' }).click();
    await expect(firstWine).toBeHidden();

    // Back rather than the menu, which the toasts of the wipe cover for a few seconds.
    await page.goBack();
    await backup.getByRole('button', { name: 'Restore database from this backup' }).click();
    const restoreDialog = page.getByRole('dialog', { name: 'Database restore' });
    await expect(restoreDialog).toBeVisible();
    await expectAccessible(page);
    await restoreDialog.getByRole('button', { name: 'Restore database' }).click();
    await expect(restoreDialog).toBeHidden();
    await expect(page.getByText('Database restored.')).toBeVisible();

    await cellar.click();
    await expect(wine).toBeVisible();
    // The assistants keep their access, but for the one revoked since the backup.
    expect(await mcpStatus(page, token)).toBe(200);
    expect(await mcpStatus(page, lost.token)).toBe(401);
});
