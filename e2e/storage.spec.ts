import { expect, type Locator, type Page } from '@playwright/test';
import { expectAccessible } from './accessibility.js';
import { addWine, logIn, logInAgain, openFromMenu, pick } from './helpers.js';
import { test } from './test.js';

/**
 * Confirms a change of bottles, held on its way to the server: the dialog stays open meanwhile,
 * since closing it would drop the guard against sending the change twice.
 */
async function confirmWhileHeld(page: Page, dialog: Locator) {
    let send = () => {};
    const held = new Promise<void>((resolve) => (send = resolve));
    await page.route(
        '**/api/bottles',
        async (route) => {
            await held;
            await route.continue();
        },
        { times: 1 }
    );
    await dialog.getByRole('button', { name: 'Confirm' }).click();
    await expect(dialog.getByRole('button', { name: 'Updating…' })).toBeDisabled();
    await expect(dialog.getByRole('button', { name: 'Close' })).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(dialog).toBeVisible();
    send();
    await expect(dialog).toBeHidden();
}

test('add a container on the storage page, put bottles in its cases, move three from the map, mark one to drink this month and see it on the map, in the banner and on its page, give it a drinking window and see it ready, find the wine in the cellar, then colour it from the admin, split a purchase and count a case', async ({
    page,
    browser
}) => {
    test.setTimeout(60_000);
    await logIn(page);
    await addWine(page, 'Cuvée Stored', 4);

    await openFromMenu(page, 'Cellar', 'Storage');
    await page.getByRole('button', { name: '+ Add container' }).click();
    const containerDialog = page.getByRole('dialog', { name: 'Add new storage container' });
    // Save is greyed until the container has a name, and the field says so.
    await expect(containerDialog.getByRole('button', { name: 'Create container' })).toBeDisabled();
    await expect(containerDialog.getByLabel('Container name')).toHaveAccessibleDescription(
        'Enter a name to save the container.'
    );
    await expectAccessible(page);
    await containerDialog.getByLabel('Container name').fill('Rack');
    await containerDialog.getByLabel('Number of cases').fill('3');
    await containerDialog.getByLabel('Capacity:').nth(2).fill('2');
    await containerDialog.getByRole('button', { name: 'Create container' }).click();
    await expect(containerDialog).toBeHidden();
    // A case is a button named after what it holds.
    await expect(page.getByRole('button', { name: 'Rack1: 0 of 5 bottles' })).toBeVisible();

    await page.getByRole('button', { name: 'View all bottles' }).click();
    const bottles = page.getByRole('dialog', { name: 'All bottles' });
    const firstStored = bottles.getByRole('row').filter({ hasText: 'Cuvée Stored' }).first();
    await expect(firstStored).toBeVisible();
    await expectAccessible(page);
    await firstStored.getByRole('button', { name: 'Edit' }).click();
    const bottleDialog = page.getByRole('dialog', { name: 'Edit wine bottle' });
    await pick(bottleDialog.getByPlaceholder('Search storage cases'), 'Rack1');
    await bottleDialog.getByRole('button', { name: 'Update bottle' }).click();
    await expect(bottleDialog).toBeHidden();

    await expect(bottles.getByRole('row').filter({ hasText: 'Rack1' })).toHaveCount(1);
    await expect(page.getByRole('button', { name: 'Rack1: 1 of 5 bottles' })).toBeVisible();

    // Deleting the container asks in Cellar's confirmation, over the container dialog.
    await page.keyboard.press('Escape');
    await expect(bottles).toBeHidden();
    await page.getByRole('button', { name: 'Edit the container Rack' }).click();
    const editDialog = page.getByRole('dialog', { name: 'Edit storage container' });
    await editDialog.getByRole('button', { name: 'Delete container' }).click();
    const confirmation = page.getByRole('dialog', { name: 'Confirm' });
    await expect(confirmation).toContainText('delete the container "Rack"');
    await expectAccessible(page);
    await confirmation.getByRole('button', { name: 'Cancel' }).click();
    await expect(confirmation).toBeHidden();
    await expect(editDialog).toBeVisible();

    // Leaving the page, by the browser's back button too, cancels the question.
    await editDialog.getByRole('button', { name: 'Delete container' }).click();
    await expect(confirmation).toBeVisible();
    await page.goBack();
    await expect(confirmation).toBeHidden();
    await page.goForward();
    await expect(page.getByRole('button', { name: 'Rack1: 1 of 5 bottles' })).toBeVisible();
    await expect(confirmation).toBeHidden();

    // The wine's bottle dialog puts the three others in Rack1: the case picker lists each case
    // under its container with its room, and greys Rack3, which has no room for them (FEAT-04).
    await openFromMenu(page, 'Cellar', 'My wines');
    await page.getByRole('button', { name: '4 bottles' }).click();
    const wineBottles = page.getByRole('dialog', { name: /Cuvée Stored/ });
    await wineBottles.getByRole('checkbox', { name: 'Select all' }).check();
    await wineBottles.getByRole('button', { name: 'Move to…' }).click();
    const wineMove = page.getByRole('dialog', { name: /Change location/ });
    await wineMove.getByLabel('Storage case').click();
    await expect(page.getByRole('option', { name: 'Rack3 2 free' })).toHaveAttribute(
        'aria-disabled',
        'true'
    );
    await expectAccessible(page);
    await page.getByRole('option', { name: 'Rack1 4 free' }).click();
    await confirmWhileHeld(page, wineMove);
    await page.keyboard.press('Escape');
    await expect(wineBottles).toBeHidden();

    // On the map, a case opens its bottles: three of them, ticked, move at once to Rack2.
    await openFromMenu(page, 'Cellar', 'Storage');
    await page.getByRole('button', { name: 'Rack1: 4 of 5 bottles' }).click();
    const caseDialog = page.getByRole('dialog', { name: 'Rack1' });
    const caseRows = caseDialog.getByRole('row').filter({ hasText: 'Cuvée Stored' });
    await expect(caseRows).toHaveCount(4);
    for (const row of [0, 1, 2]) {
        await caseRows.nth(row).getByRole('checkbox').check();
    }
    await caseDialog.getByRole('button', { name: 'Move to…' }).click();
    const caseMove = page.getByRole('dialog', { name: /Change location/ });
    await caseMove.getByLabel('Storage case').click();
    await expect(page.getByRole('option', { name: 'Rack1 Current case' })).toHaveAttribute(
        'aria-disabled',
        'true'
    );
    await expect(page.getByRole('option', { name: 'Rack3 2 free' })).toHaveAttribute(
        'aria-disabled',
        'true'
    );
    await page.getByRole('option', { name: 'Rack2 5 free' }).click();
    await caseMove.getByRole('button', { name: 'Confirm' }).click();
    await expect(caseMove).toBeHidden();
    // The dialog and the map behind it follow, without a reload.
    await expect(caseRows).toHaveCount(1);
    await expect(caseDialog).toContainText('1 of 5 places used');
    await page.keyboard.press('Escape');
    await expect(page.getByRole('button', { name: 'Rack2: 3 of 5 bottles' })).toBeVisible();

    // A bottle of a case is marked drunk from its menu, with the status dialog.
    await page.getByRole('button', { name: 'Rack2: 3 of 5 bottles' }).click();
    const rack2 = page.getByRole('dialog', { name: 'Rack2' });
    await rack2.getByRole('button', { name: 'Actions for Cuvée Stored 2018' }).first().click();
    await page.getByRole('menuitem', { name: 'Mark as drunk' }).click();
    const status = page.getByRole('dialog', { name: 'Change the status of 1 bottle' });
    await confirmWhileHeld(page, status);
    await expect(rack2.getByRole('row').filter({ hasText: 'Cuvée Stored' })).toHaveCount(2);

    // Another is to drink this month, in one click from its menu (FEAT-05).
    await rack2.getByRole('button', { name: 'Actions for Cuvée Stored 2018' }).first().click();
    await page.getByRole('menuitem', { name: 'Drinking window' }).click();
    const dating = page.getByRole('dialog', { name: 'Drinking window' });
    await expect(dating).toBeVisible();
    await expectAccessible(page);
    await dating.getByRole('button', { name: /^This month/ }).click();
    await expect(dating).toBeHidden();
    await page.keyboard.press('Escape');
    await expect(rack2).toBeHidden();

    // The marker of the map, off at first, names it in its case.
    const marker = page.getByRole('button', { name: 'Bottles to drink' });
    await expect(marker).toHaveAttribute('aria-pressed', 'false');
    await marker.click();
    await expect(
        page.getByRole('button', { name: 'Rack2: 2 of 5 bottles. To drink: 1 this month' })
    ).toBeVisible();
    await expectAccessible(page);
    await page.getByRole('button', { name: 'Grid', exact: true }).click();
    await expect(
        page.getByRole('button', { name: 'Rack2: 2 of 5 bottles. To drink: 1 this month' })
    ).toBeVisible();
    await expectAccessible(page);
    await page.getByRole('button', { name: 'Table', exact: true }).click();
    await marker.click();
    await page.getByRole('button', { name: 'Rack2: 2 of 5 bottles' }).click();

    // The name of the wine opens its page, whose "Show in the cellar" highlights its cases.
    await rack2.getByRole('link', { name: 'Cuvée Stored' }).first().click();
    await page.getByRole('link', { name: 'Show in the cellar' }).click();
    await expect(page.getByText('Cases holding Cuvée Stored: Rack1, Rack2')).toBeVisible();
    await expect(
        page.getByRole('button', { name: 'Rack1: 1 of 5 bottles, holds the wine shown' })
    ).toBeVisible();
    await expect(
        page.getByRole('button', { name: 'Rack2: 2 of 5 bottles, holds the wine shown' })
    ).toBeVisible();
    await expectAccessible(page);
    await expect(page.getByRole('button', { name: 'Rack3: 0 of 2 bottles' })).toBeVisible();
    await page.getByRole('button', { name: 'Show all' }).click();
    await expect(page).toHaveURL(/\/storage$/);
    await expect(page.getByRole('button', { name: 'Rack1: 1 of 5 bottles' })).toBeVisible();
    // The map takes the whole width of the screen; the header keeps the page width (UI-35).
    const screenWidth = await page.evaluate(() => document.documentElement.clientWidth);
    expect((await page.locator('main').boundingBox())!.width).toBe(screenWidth);
    expect((await page.locator('header > div').boundingBox())!.width).toBeLessThan(screenWidth);

    // The banner of the wine list counts it this month, and unfolds it under that rank.
    await openFromMenu(page, 'Cellar', 'My wines');
    await expect(page.getByText('1 this month')).toBeVisible();
    await page.getByRole('button', { name: 'Show the list' }).click();
    await expect(
        page.getByRole('region', { name: 'This month' }).getByRole('link', { name: /Cuvée Stored/ })
    ).toBeVisible();
    await expectAccessible(page);

    // The banner leads to the page of every bottle to drink, which finds it among this month's
    // (FEAT-18).
    await page.getByRole('link', { name: /^See the/ }).click();
    await expect(page.getByRole('heading', { name: 'To drink', level: 1 })).toBeVisible();
    const thisMonth = page.getByRole('button', { name: '1 this month' });
    await thisMonth.click();
    await expect(thisMonth).toHaveAttribute('aria-pressed', 'true');
    await expect(page).toHaveURL(/rank=this_month/);
    const rows = page.getByRole('row').filter({ has: page.getByRole('link') });
    await expect(rows).toHaveCount(1);
    await expect(rows.getByRole('link', { name: 'Cuvée Stored' })).toBeVisible();
    // Its selection bar, the one of every bottle list, with this list's actions (UI-34).
    await rows.getByRole('checkbox').check();
    for (const name of ['Drinking window', 'Move to…', 'Change bottle availability']) {
        await expect(page.getByRole('button', { name, exact: true })).toBeVisible();
    }
    const review = page.getByText('Review selection and plan a meal');
    await review.click();
    const remove = page.getByRole('button', { name: /^Remove from selection/ });
    await expect(remove).toHaveAccessibleName(/Cuvée Stored 2018.*Rack2/);
    await expectAccessible(page);
    await remove.click();
    await expect(review).toBeHidden();
    await rows.getByRole('checkbox').check();
    await page.getByRole('button', { name: 'Clear selection' }).click();
    // The button leaves with the selection: the focus goes to the list, not the page (UI-38).
    await expect(page.getByRole('checkbox', { name: 'Select all' })).toBeFocused();

    // A window open since last year that ends next year makes it ready, a rank of this page only,
    // with its filter (FEAT-19).
    const year = new Date().getFullYear();
    await rows.getByRole('button', { name: 'Actions for Cuvée Stored 2018' }).click();
    await page.getByRole('menuitem', { name: 'Drinking window' }).click();
    await dating.getByRole('button', { name: /^Choose/ }).click();
    for (const [end, chosen] of [
        ['From', year - 1],
        ['Before the end of', year + 1]
    ] as const) {
        await dating
            .getByRole('group', { name: end })
            .getByRole('combobox', { name: 'Year' })
            .click();
        await page.getByRole('option', { name: String(chosen), exact: true }).click();
        await expect(page.getByRole('listbox')).toHaveCount(0);
    }
    await dating.getByRole('button', { name: 'Confirm' }).click();
    await expect(dating).toBeHidden();
    const ready = page.getByRole('button', { name: '1 ready' });
    await ready.click();
    await expect(page).toHaveURL(/rank=ready/);
    await expect(rows).toHaveCount(1);
    await expect(rows.getByText('Ready', { exact: true })).toBeVisible();
    // The end keeps the month of the date it had, this month, with the year chosen.
    await expect(rows.getByText(new RegExp(`^${year - 1}\\s– \\S+ ${year + 1}$`))).toBeVisible();

    // A visitor sees what a case holds and ticks bottles; an action asks for the code over the case,
    // which keeps the bottle ticked once logged in, the action not run (UI-34).
    const visitorContext = await browser.newContext();
    const visitor = await visitorContext.newPage();
    await visitor.goto(new URL('/storage', page.url()).href);
    const visitorCase = visitor.getByRole('dialog', { name: 'Rack1' });
    // Opened once hydrated: a click before then does nothing.
    await expect(async () => {
        await visitor.getByRole('button', { name: 'Rack1: 1 of 5 bottles' }).click();
        await expect(visitorCase).toBeVisible({ timeout: 1000 });
    }).toPass();
    const box = visitorCase.getByRole('checkbox', { name: 'Select this bottle' });
    await box.check();
    await expect(visitorCase.getByRole('status')).toHaveText('1 bottle selected');
    await visitorCase.getByRole('button', { name: 'Move to…' }).click();
    // A click lands on its field: the login dialog is above the case's, not hidden under it.
    const login = visitor.getByRole('dialog', { name: 'Access code required' });
    await login.getByLabel('Access code', { exact: true }).click();
    await logInAgain(visitor);
    await expect(login).toBeHidden();
    await expect(box).toBeChecked();
    await expect(visitor.getByRole('dialog', { name: /Change location/ })).toBeHidden();
    await visitorContext.close();

    // A colour picked in the admin fills the place of the wine's bottle (FEAT-03).
    await openFromMenu(page, 'Settings', 'Admin');
    await page.getByRole('link', { name: 'Data', exact: true }).click();
    await page.getByRole('link', { name: 'Wine colors' }).click();
    // A new colour's picker starts on the colour of its name, as the API gives it.
    await page.getByRole('button', { name: 'Add wine color' }).click();
    const addDialog = page.getByRole('dialog', { name: 'Add wine color' });
    await addDialog.getByLabel('Color name').fill('Red');
    await expect(addDialog.getByLabel('Shade')).toHaveValue('#7b1e2b');
    await addDialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(addDialog).toBeHidden();
    await page
        .getByRole('listitem')
        .filter({ hasText: 'Rouge' })
        .getByRole('button', { name: 'Edit' })
        .click();
    const colorDialog = page.getByRole('dialog', { name: 'Edit wine color' });
    await colorDialog.getByLabel('Shade').fill('#123456');
    await colorDialog.getByRole('button', { name: 'Save' }).click();
    await expect(colorDialog).toBeHidden();

    // The server searches the bottles of the admin, without accents; a link to the bare list
    // clears the search.
    const bottlesLink = page.getByRole('link', { name: 'Wine bottles' });
    await bottlesLink.click();
    const bottleSearch = page.getByRole('textbox', { name: 'Search bottles…' });
    const storedBottles = page.getByRole('listitem').filter({ hasText: 'Cuvée Stored' });
    await bottleSearch.fill('zzz');
    await expect(page.getByText('Nothing matches your search.')).toBeVisible();
    await bottleSearch.fill('cuvee stored');
    await expect(storedBottles.first()).toBeVisible();
    await expectAccessible(page);
    await expect(page).toHaveURL(/\?search=cuvee\+stored$/);
    await bottlesLink.click();
    await expect(bottleSearch).toHaveValue('');
    await expect(storedBottles.first()).toBeVisible();
    await openFromMenu(page, 'Cellar', 'Storage');
    await expect(
        page.getByRole('button', { name: 'Rack1: 1 of 5 bottles' }).locator('svg.wine-color')
    ).toHaveCSS('fill', 'rgb(18, 52, 86)');

    // A six-bottle purchase fills Rack1 and leaves one place in Rack2.
    await openFromMenu(page, 'Cellar', 'My wines');
    await page.getByRole('button', { name: 'Add bottle', exact: true }).click();
    const purchase = page.getByRole('dialog', { name: 'Add wine bottle' });
    await pick(purchase.getByPlaceholder('Search wines'), 'Cuvée Stored');
    await pick(purchase.getByPlaceholder('Search wine formats'), '75 cl');
    await purchase.getByLabel('Number of bottles').fill('6');
    await pick(purchase.getByPlaceholder('Search storage cases'), 'Rack1');
    await purchase.getByRole('button', { name: 'Split between cases' }).click();
    const counts = purchase.getByRole('spinbutton');
    await expect(counts.nth(0)).toHaveValue('4');
    await expect(counts.nth(1)).toHaveValue('2');
    const save = purchase.getByRole('button', { name: 'Save bottle' });
    await counts.nth(1).fill('1');
    await expect(save).toBeDisabled();
    await expectAccessible(page);
    await counts.nth(1).fill('2');
    await save.click();
    await expect(purchase).toBeHidden();
    await openFromMenu(page, 'Cellar', 'Storage');
    await expect(page.getByRole('button', { name: 'Rack1: 5 of 5 bottles' })).toBeVisible();
    await page.getByRole('button', { name: 'Rack2: 4 of 5 bottles' }).click();

    // Read a label from the neighbouring case without assuming the next automatic number.
    const inRack1 = async () => {
        const list: {
            id: string;
            barcode: string;
            availability: string;
            storageCase: { name: string } | null;
        }[] = await (await page.request.get('/api/bottles')).json();
        // A consumed bottle keeps its case without being there.
        return list.filter(
            (b) => b.storageCase?.name === 'Rack1' && b.availability === 'available'
        );
    };
    const [{ barcode }] = await inRack1();
    await rack2.getByRole('button', { name: 'Count this case' }).click();
    const count = page.getByRole('dialog', { name: 'Inventory · Rack2' });
    // Checking a row moves it out of the list and focuses the next missing bottle.
    const nextMissing = count.getByRole('checkbox', { checked: false }).first();
    await nextMissing.press('Space');
    await expect(nextMissing).toBeFocused();
    const reader = count.getByRole('textbox', { name: 'Barcode' });
    for (const code of [barcode, barcode, 'UNKNOWN-LABEL']) {
        await reader.fill(code);
        await reader.press('Enter');
    }
    await expect(count).toContainText('Expected bottles found · 1/4');
    await expect(count).toContainText('Repeat scans (1)');
    await expect(count).toContainText('Unknown codes (1)');
    const correct = count.getByRole('button', { name: 'Move to Rack2…' });
    await correct.click();
    await caseMove.getByRole('button', { name: 'Cancel' }).click();
    expect(await inRack1()).toHaveLength(5);
    await correct.click();
    await caseMove.getByRole('button', { name: 'Confirm' }).click();
    await expect(count).toContainText('Expected bottles found · 2/5');
    await expect(count).toContainText('Unknown codes (1)');
    expect(await inRack1()).toHaveLength(4);

    // Another person drinks a bottle between its scan and its move: the count says so, moves
    // nothing and keeps its readings.
    const [drunk] = await inRack1();
    await reader.fill(drunk.barcode);
    await reader.press('Enter');
    await expect(correct).toBeVisible();
    const elsewhere = await page.request.patch('/api/bottles', {
        headers: { origin: new URL(page.url()).origin },
        data: { ids: [drunk.id], changes: { availability: 'consumed' } }
    });
    expect(elsewhere.ok()).toBe(true);
    await correct.click();
    await expect(count.getByRole('alert')).toContainText('This bottle changed');
    await expectAccessible(page);
    await expect(caseMove).toBeHidden();
    await expect(count).toContainText('Unexpected bottles (1)');
    await expect(correct).toBeHidden();
    await expect(count).toContainText('Expected bottles found · 2/5');
    await expect(count).toContainText('Unknown codes (1)');

    // Another person deletes the case being counted: its count closes and says why.
    await page.keyboard.press('Escape');
    await expect(count).toBeHidden();
    await page.keyboard.press('Escape');
    await expect(rack2).toBeHidden();
    await page.getByRole('button', { name: 'Rack3: 0 of 2 bottles' }).click();
    const rack3 = page.getByRole('dialog', { name: 'Rack3', exact: true });
    await rack3.getByRole('button', { name: 'Count this case' }).click();
    const emptyCount = page.getByRole('dialog', { name: 'Inventory · Rack3' });
    const [neighbour] = await inRack1();
    await emptyCount.getByRole('textbox', { name: 'Barcode' }).fill(neighbour.barcode);
    await page.keyboard.press('Enter');
    const cases: { id: string; name: string }[] = await (
        await page.request.get('/api/storage-cases')
    ).json();
    const deleted = await page.request.delete(
        `/api/storage-cases/${cases.find((c) => c.name === 'Rack3')!.id}`,
        { headers: { origin: new URL(page.url()).origin } }
    );
    expect(deleted.ok()).toBe(true);
    await emptyCount.getByRole('button', { name: 'Move to Rack3…' }).click();
    await expect(page.getByText('This case was deleted, the count was closed.')).toBeVisible();
    await expect(emptyCount).toBeHidden();
    await expect(page.getByRole('button', { name: /^Rack3/ })).toBeHidden();

    // A case of more than 50 bottles opens on its first page; the selection covers the whole case.
    const stored: { definitionId: string; formatId: string; definition: { name: string } }[] =
        await (await page.request.get('/api/bottles')).json();
    const { definitionId, formatId } = stored.find((b) => b.definition.name === 'Cuvée Stored')!;
    const post = async (url: string, data: object) => {
        const answer = await page.request.post(url, {
            headers: { origin: new URL(page.url()).origin },
            data
        });
        expect(answer.ok()).toBe(true);
        return answer.json();
    };
    const bulk = await post('/api/storage-containers', {
        name: 'Bulk',
        cases: ['1'],
        caseCapacities: [100]
    });
    const storageCaseId = bulk.cases[0].id;
    await post('/api/bottles', { definitionId, formatId, storageCaseId, quantity: 100 });
    await page.reload();
    const bulkCase = page.getByRole('dialog', { name: 'Bulk1' });
    // Opened once hydrated: a click before then does nothing.
    await expect(async () => {
        await page.getByRole('button', { name: 'Bulk1: 100 of 100 bottles' }).click();
        await expect(bulkCase).toBeVisible({ timeout: 1000 });
    }).toPass();
    const bulkRows = bulkCase.getByRole('row').filter({ has: page.getByRole('link') });
    await expect(bulkRows).toHaveCount(50);
    const everyBottle = bulkCase.getByRole('checkbox', { name: 'Select all' });
    await everyBottle.check();
    const selectionCount = bulkCase.getByRole('status');
    await expect(selectionCount).toHaveText('100 bottles selected');
    // The next page opens on its first bottles, wherever the list was scrolled.
    await bulkRows.last().scrollIntoViewIfNeeded();
    await expect(everyBottle).not.toBeInViewport();
    await bulkCase.getByRole('button', { name: 'Next' }).click();
    await expect(everyBottle).toBeInViewport();
    await expect(bulkRows.first()).toBeInViewport();
    // The focus left the button, greyed on the last page, for the list, where Space ticks nothing.
    await expect(bulkCase.locator('[tabindex="-1"]:focus')).toContainText('Cuvée Stored');
    await page.keyboard.press('Space');
    await expect(selectionCount).toHaveText('100 bottles selected');
    await expect(bulkCase.getByText('Showing 51 to 100 of 100')).toBeVisible();
    await expect(bulkRows.getByRole('checkbox', { checked: true })).toHaveCount(50);
    await bulkRows.first().getByRole('checkbox').uncheck();
    await expect(selectionCount).toHaveText('99 bottles selected');
    await expectAccessible(page);
    await expect(everyBottle).toBeChecked({ indeterminate: true });
    // A sort starts again from the first page and keeps the selection.
    await bulkCase.getByRole('columnheader', { name: 'Wine' }).getByRole('button').click();
    await expect(bulkRows).toHaveCount(50);
    await expect(bulkCase.getByText('Showing 1 to 50 of 100')).toBeVisible();
    await expect(selectionCount).toHaveText('99 bottles selected');
    await bulkCase.getByRole('button', { name: 'Clear selection' }).click();
    await expect(everyBottle).toBeFocused();
});
