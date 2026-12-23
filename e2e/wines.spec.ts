import { expect, type Locator, type Page } from '@playwright/test';
import { expectAccessible } from './accessibility.js';
import {
    addWine,
    addWineThenBottle,
    expectLoggedIn,
    jpegInfo,
    logIn,
    openFromMenu,
    phonePhoto,
    pick
} from './helpers.js';
import { test } from './test.js';

test('log in, add a wine and two bottles from the wine list, and buy a wine of the wishlist', async ({
    page
}) => {
    test.setTimeout(60_000);
    await logIn(page);
    // Back to a ?login page while logged in: the page asks the server, and still shows the session.
    // Once hydrated, so that the link and Back are navigations within the page. Not /wines, whose
    // filters rewrite its URL.
    await page.goto('/preferences?login', { waitUntil: 'networkidle' });
    await page.getByRole('link', { name: 'Statistics' }).click();
    await expect(page).toHaveURL(/\/statistics$/);
    await page.goBack();
    await expect(page).toHaveURL(/\/preferences\?login$/);
    await expectLoggedIn(page);
    await expect(page.getByRole('dialog')).toBeHidden();

    await addWine(page, 'Château Journey', 2);

    // Every card has the same size, whatever the length of its texts: a name that does not fit
    // is measured as cut and fades out.
    const longName = 'Clos des Grandes Vignes « Les Perrières » Vieilles Vignes';
    await addWine(page, longName, 1);
    const card = (name: string) =>
        page.locator('[data-slot="card"]').filter({ has: page.getByRole('heading', { name }) });
    const [long, short] = [card(longName), card('Château Journey')];
    expect((await long.boundingBox())!.height).toBe((await short.boundingBox())!.height);
    await expect(long.getByRole('heading').locator('.cut')).toHaveCount(1);
    await expect(short.getByRole('heading').locator('.cut')).toHaveCount(0);
    // A cut text opens the wine like the rest of the card, while it scrolls on hover and, with
    // reduced motion, while its fade stays: on a narrow card, the producer and region are cut.
    await page.setViewportSize({ width: 390, height: 844 });
    const producer = long.locator('.scrolling-text', { hasText: 'Unknown producer · ' });
    await expect(producer).toHaveClass(/\bcut\b/);
    for (const reducedMotion of ['no-preference', 'reduce'] as const) {
        await page.emulateMedia({ reducedMotion });
        // A click where the text shows: the text lets the pointer through to the link, so a
        // click on the element itself would wait for it to take the pointer.
        await producer.scrollIntoViewIfNeeded();
        const box = (await producer.boundingBox())!;
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        await page.mouse.down();
        await page.mouse.up();
        await expect(page.getByRole('heading', { level: 1, name: longName })).toBeVisible();
        await page.goBack();
    }
    await page.emulateMedia({ reducedMotion: null });
    await page.setViewportSize({ width: 1280, height: 720 });

    // A name typed on the wishlist, with a photo of its label, a note and a quantity, added in one
    // go (UI-36), becomes a wine, then a bottle; the wine leaves the wishlist only when the user
    // says so (FEAT-02).
    await openFromMenu(page, 'Purchases', 'Wishlist');
    const photo = await phonePhoto(page);
    expect(jpegInfo(photo)).toEqual({ width: 2000, height: 1000, exif: true });
    /** Chooses the photo as a file in a form, as it is. */
    const choosePhoto = async (form: Page | Locator, name: string) => {
        const chooser = page.waitForEvent('filechooser');
        await form.getByRole('button', { name: 'Choose a file' }).click();
        await (await chooser).setFiles({ name, mimeType: 'image/jpeg', buffer: photo });
        await page
            .getByRole('dialog', { name: 'Rotate and crop the photo' })
            .getByRole('button', { name: 'Use this photo' })
            .click();
    };
    await choosePhoto(page, 'wish.jpg');
    // A wine of the cellar chosen, then given up: the focus follows each field, and the photo
    // kept for the name is still shown.
    await page.getByLabel('Wine name').fill('Journey');
    await page.getByRole('button', { name: /^Château Journey/ }).click();
    await expect(page.getByRole('button', { name: 'Choose another wine' })).toBeFocused();
    await page.getByRole('button', { name: 'Choose another wine' }).click();
    await expect(page.getByLabel('Wine name')).toBeFocused();
    const keptPhoto = page.getByRole('img', { name: 'Wine preview' });
    await expect
        .poll(() => keptPhoto.evaluate((img: HTMLImageElement) => img.naturalWidth))
        .toBeGreaterThan(0);
    await page.getByLabel('Wine name').fill('Clos Wished');
    await page.getByLabel('Notes').fill('Seen at the wine fair');
    await page.getByLabel('Planned quantity').fill('2');
    await page.getByRole('button', { name: 'Add the wish' }).click();
    const wish = page
        .getByRole('listitem')
        .filter({ has: page.getByRole('heading', { name: 'Clos Wished' }) });
    await expect(wish).toBeVisible();
    await expect(wish).toContainText('Seen at the wine fair');
    await expect(wish).toContainText('2 bottles to buy');
    await expectAccessible(page);
    await expect(page.getByLabel('Wine name')).toBeFocused();
    // Without a wine in shortage, Purchases shows a dot, named by the number of wishes.
    await expect(
        page.getByRole('navigation', { name: 'Menu' }).getByRole('link', { name: /^Purchases/ })
    ).toHaveAccessibleName('Purchases 1 wish');

    // Edited in its dialog: the note and the quantity change, the photo stays.
    await wish.getByRole('button', { name: 'Edit the wish Clos Wished' }).click();
    const editedWish = page.getByRole('dialog', { name: 'Edit the wish' });
    await expect(editedWish.getByLabel('Notes')).toHaveValue('Seen at the wine fair');
    await editedWish.getByLabel('Notes').fill('Seen again');
    await editedWish.getByLabel('Planned quantity').fill('3');
    await editedWish.getByRole('button', { name: 'Save' }).click();
    await expect(editedWish).toBeHidden();
    await expect(wish).toContainText('Seen again');
    await expect(wish).toContainText('3 bottles to buy');

    await wish.getByRole('button', { name: 'Create the wine' }).click();
    const wishWine = page.getByRole('dialog', { name: 'Add wine' });
    await expect(wishWine.getByLabel('Wine name')).toHaveValue('Clos Wished');
    const wishLabel = wishWine.getByRole('img', { name: 'Wine preview' });
    await expect(wishLabel).toHaveAttribute('src', /^\/uploads\/thumbs\/wine-/);
    const labelUrl = await wishLabel.getAttribute('src');
    // A producer that no wine has yet is created from the wine form, as typing it did (FEAT-07).
    await pick(wishWine.getByPlaceholder('Search a producer'), 'Domaine du Voyage');
    await pick(wishWine.getByPlaceholder('Search appellations'), 'Margaux');
    await pick(wishWine.getByPlaceholder('Search wine types'), 'Vin');
    await pick(wishWine.getByPlaceholder('Search wine colors'), 'Rouge');
    await wishWine.getByRole('button', { name: 'Save & add bottle' }).click();
    const wishBottle = page.getByRole('dialog', { name: 'Add wine bottle' });
    // The wine is named with its producer, as the bottle form names every wine that has one.
    await expect(wishBottle.getByPlaceholder('Search wines')).toHaveValue(
        'Clos Wished - Domaine du Voyage'
    );
    await pick(wishBottle.getByPlaceholder('Search wine formats'), '75 cl');
    await wishBottle.getByRole('button', { name: 'Save bottle' }).click();
    // The wish, linked to its wine, waits for the user's answer.
    const offer = page.getByRole('dialog', { name: 'Confirm' });
    await expect(offer).toContainText('This wine is on your wishlist');
    await expect(wish.getByRole('img', { name: 'Clos Wished' })).toHaveAttribute('src', labelUrl!);
    await expect(wish.getByRole('button', { name: 'I bought some: Clos Wished' })).toBeVisible();
    await offer.getByRole('button', { name: 'Remove from the list' }).click();
    await expect(page.getByText('Your wishlist is empty')).toBeVisible();
    await openFromMenu(page, 'Cellar', 'My wines');

    // The producer's name on the card leads to its page, which lists its wine.
    await page.getByRole('link', { name: 'Domaine du Voyage' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Domaine du Voyage' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Clos Wished' })).toBeVisible();
    // A photo chosen in its dialog is uploaded with the save, and shown on the page.
    await page.getByRole('button', { name: 'Edit the producer' }).click();
    const producerDialog = page.getByRole('dialog', { name: 'Edit the producer' });
    await choosePhoto(producerDialog, 'estate.jpg');
    await producerDialog.getByRole('button', { name: 'Save' }).click();
    await expect(producerDialog).toBeHidden();
    await expect(page.getByRole('img', { name: 'Domaine du Voyage' })).toHaveAttribute(
        'src',
        /^\/uploads\/thumbs\//
    );
    // So is that of a wine, in place of the one it had.
    await page.getByRole('link', { name: 'Clos Wished' }).click();
    await page.getByRole('button', { name: 'Edit wine' }).click();
    const wineDialog = page.getByRole('dialog', { name: 'Edit wine' });
    await choosePhoto(wineDialog, 'new-label.jpg');
    await wineDialog.getByRole('button', { name: 'Update wine' }).click();
    await expect(wineDialog).toBeHidden();
    const newLabel = page.getByRole('img', { name: 'Clos Wished' }).first();
    await expect(newLabel).toHaveAttribute('src', /^\/uploads\/thumbs\//);
    await expect(newLabel).not.toHaveAttribute('src', labelUrl!);
    await page.goBack();
    await page.goBack();

    // The other journeys add wines too.
    await page.getByLabel('Search', { exact: true }).fill('Château Journey');
    await expect(page.getByText('1 wine (2 bottles in all)')).toBeVisible();
    await expect(page.getByRole('button', { name: '2 bottles' })).toBeVisible();
    await page.getByRole('button', { name: 'Ascending order' }).click();
    // The search and the sort are in the URL, which keeps them for the way back from the wine
    const query = () => new URL(page.url()).searchParams;
    await expect.poll(() => query().get('search')).toBe('Château Journey');
    await expect.poll(() => query().get('dir')).toBe('desc');

    // A filter chosen with the keyboard alone: two colours match "Ro", the arrows reach Rouge.
    const color = page.getByRole('combobox', { name: 'Color' });
    await color.focus();
    await page.keyboard.type('Ro');
    const options = page.getByRole('listbox').getByRole('option');
    await expect(options).toHaveCount(2);
    // The list of a filter closes with a resize.
    await expectAccessible(page, { phone: false });
    const presses = (await options.allTextContents()).indexOf('Rouge') + 1;
    for (let i = 0; i < presses; i++) await page.keyboard.press('ArrowDown');
    await expect(options.filter({ hasText: 'Rouge' })).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('Enter');
    await expect(color).toHaveValue('Rouge');
    await expect.poll(() => query().get('color')).toBeTruthy();
    await expect(page.getByText('1 wine (2 bottles in all)')).toBeVisible();

    // The list view (FEAT-10), chosen on the page: the URL keeps it, for the way back from the
    // wine. A click anywhere on a row opens its wine, as on a card.
    await page
        .getByRole('radiogroup', { name: 'View' })
        .getByRole('radio', { name: 'List' })
        .click();
    await expect.poll(() => query().get('view')).toBe('list');
    const row = page.getByRole('row').filter({ hasText: 'Château Journey' });
    await expect(row.getByRole('button', { name: '2 bottles' })).toBeVisible();
    // The mouse clicks the screen, not the page: the row must be on it, under the banner of the
    // bottles to drink that the other journeys leave.
    await row.scrollIntoViewIfNeeded();
    const region = (await row.getByRole('cell').nth(1).boundingBox())!;
    await page.mouse.click(region.x + region.width / 2, region.y + region.height / 2);
    await expect(page.getByText('2 bottles in stock')).toBeVisible();

    // A photo of the label as a phone writes it, through the preview that turns and crops it. It
    // is stored the right way up (portrait), shrunk, without its EXIF data and GPS position.
    const chooser = page.waitForEvent('filechooser');
    await page.getByRole('button', { name: 'Choose a file' }).click();
    await (await chooser).setFiles({ name: 'label.jpg', mimeType: 'image/jpeg', buffer: photo });
    const preview = page.getByRole('dialog', { name: 'Rotate and crop the photo' });
    // Half a turn keeps the photo upright: both buttons turn it
    await preview.getByRole('button', { name: 'Rotate right' }).click();
    await preview.getByRole('button', { name: 'Rotate right' }).click();
    await expect(preview.getByRole('button', { name: 'Use this photo' })).toBeEnabled();
    await expectAccessible(page);
    await preview.getByRole('button', { name: 'Use this photo' }).click();
    await expect(preview).toBeHidden();
    const shown = page.getByRole('img', { name: 'Château Journey' });
    // The page shows a small copy, whose link opens the photo itself.
    await expect(shown).toHaveAttribute('src', /^\/uploads\/thumbs\/wine-.*\.jpg$/);
    const photoUrl = await page.getByRole('link').filter({ has: shown }).getAttribute('href');
    expect(photoUrl).toMatch(/^\/uploads\/wines\/wine-.*\.jpg$/);
    const stored = await page.request.get(photoUrl!);
    expect(jpegInfo(await stored.body())).toEqual({ width: 800, height: 1600, exif: false });
    await expect(page.getByText('Main photo', { exact: true })).toBeVisible();

    await page.goBack();
    await expect(page.getByLabel('Search', { exact: true })).toHaveValue('Château Journey');
    await expect(page.getByRole('button', { name: 'Descending order' })).toBeVisible();
    await expect(page.getByText('1 wine (2 bottles in all)')).toBeVisible();
    await expect(row.getByRole('link', { name: 'Château Journey' })).toBeVisible();

    // Without a view in the URL, the preference chooses it; the switch does not change it.
    await openFromMenu(page, 'Settings', 'Preferences');
    await page
        .getByRole('radiogroup', { name: 'Default wine list view' })
        .getByRole('radio', { name: 'List' })
        .click();
    // A wide page takes 95 % of the screen, header included (UI-35).
    await page
        .getByRole('radiogroup', { name: 'Page width' })
        .getByRole('radio', { name: 'Wide' })
        .click();
    const screenWidth = await page.evaluate(() => document.documentElement.clientWidth);
    await expect
        .poll(async () => (await page.locator('header > div').boundingBox())?.width)
        .toBeCloseTo(screenWidth * 0.95, 0);
    await openFromMenu(page, 'Cellar', 'My wines');
    await expect(page.getByRole('table')).toBeVisible();
    await page.getByRole('radio', { name: 'Cards' }).click();
    await expect.poll(() => query().get('view')).toBe('cards');
    await expect(page.getByRole('table')).toBeHidden();
    await page.goto('/preferences');
    await expect(
        page.getByRole('radiogroup', { name: 'Default wine list view' }).getByRole('radio', {
            name: 'List'
        })
    ).toHaveAttribute('aria-checked', 'true');

    // A bottle added to a new wine, then cancelled, leaves no wine chosen for the next one.
    const bottleDialog = await addWineThenBottle(page, 'Château Cancelled');
    await bottleDialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(bottleDialog).toBeHidden();
    await page.getByRole('button', { name: 'Add bottle', exact: true }).click();
    const wine = bottleDialog.getByPlaceholder('Search wines');
    await expect(wine).toHaveValue('');

    // A refused save brings the first field in error into view and focuses it, with its message,
    // on a phone too, where the save button is a whole screen below the first field.
    await page.setViewportSize({ width: 390, height: 844 });
    await bottleDialog.getByRole('button', { name: 'Save bottle' }).click();
    await expect(wine).toBeFocused();
    await expect(wine).toBeInViewport();
    await expect(wine).toHaveAttribute('aria-invalid', 'true');
    await expect(wine).toHaveAccessibleDescription(/Required/);
    await expectAccessible(page);

    // Even when closed after entry, the invalid section must reopen and announce the error.
    await pick(wine, 'Château Cancelled');
    await pick(bottleDialog.getByPlaceholder('Search wine formats'), '75 cl');
    const windowSection = bottleDialog.locator('summary').filter({ hasText: 'Drinking window' });
    await windowSection.click();
    const year = (name: string) =>
        bottleDialog.getByRole('group', { name }).getByRole('combobox', { name: 'Year' });
    const currentYear = new Date().getFullYear();
    for (const [name, value] of [
        ['From', currentYear + 5],
        ['Before the end of', currentYear + 3]
    ] as const) {
        await year(name).click();
        await page.getByRole('option', { name: String(value), exact: true }).click();
        await expect(page.getByRole('listbox')).toHaveCount(0);
    }
    await windowSection.click();
    await bottleDialog.getByRole('button', { name: 'Save bottle' }).click();
    await expect(year('From')).toBeFocused();
    await expect(year('From')).toBeInViewport();
    await expect(year('From')).toHaveAccessibleDescription(/ends before/);
    await year('Before the end of').click();
    await page.getByRole('option', { name: String(currentYear + 6), exact: true }).click();
    await expect(year('From')).not.toHaveAttribute('aria-invalid', 'true');

    // A cold visit with photos hidden must not fetch the label, even before hydration.
    const requests: string[] = [];
    await page.route('**/uploads/**', (route) => {
        requests.push(route.request().url());
        return route.continue();
    });
    await page.evaluate(() => localStorage.setItem('wine-cellar-show-images', 'false'));
    await page.goto('/wines?view=cards', { waitUntil: 'networkidle' });
    await expect(short).toBeVisible();
    const photos = page.locator('#show-images-toggle');
    await expect(photos).toHaveAttribute('aria-checked', 'false');
    expect(requests).toEqual([]);
    await photos.click();
    const label = short.getByRole('img', { name: 'Château Journey' });
    await expect(label).toHaveAttribute('loading', 'lazy');
    await label.scrollIntoViewIfNeeded();
    await expect
        .poll(() => label.evaluate((image: HTMLImageElement) => image.naturalWidth))
        .toBeGreaterThan(0);
    // The list loads a small copy, made by the server, not the photo itself.
    expect(requests.filter((url) => !url.includes('/uploads/thumbs/'))).toEqual([]);

    // Keep the labelled wine on the second page of this search. Scanning still finds it
    // from the first page, and changing the view preserves the page number.
    const wines: {
        definition: {
            name: string;
            id: string;
            appellationId: string;
            typeId: string;
            colorId: string;
        };
        bottles: { formatId: string }[];
    }[] = await (await page.request.get('/api/wines')).json();
    const journey = wines.find(({ definition }) => definition.name === 'Château Journey')!;
    const { id, appellationId, typeId, colorId } = journey.definition;
    const headers = { Origin: new URL(page.url()).origin };
    const barcode = 'JOURNEY-987654';
    await expect(
        await page.request.post('/api/bottles', {
            headers,
            data: { definitionId: id, formatId: journey.bottles[0].formatId, barcode }
        })
    ).toBeOK();
    const staleCode = 'GONE-4321';
    const extra = await page.request.post('/api/bottles', {
        headers,
        data: { definitionId: id, formatId: journey.bottles[0].formatId, barcode: staleCode }
    });
    await expect(extra).toBeOK();
    const [stale] = (await extra.json()).bottles;
    const seeded = await Promise.all(
        Array.from({ length: 25 }, (_, i) =>
            page.request.post('/api/definitions', {
                headers,
                data: { name: 'Château Journey ' + (i + 1), appellationId, typeId, colorId }
            })
        )
    );
    for (const response of seeded) await expect(response).toBeOK();
    await page.goto('/wines?search=Journey&sort=name&dir=desc&view=cards&perPage=25', {
        waitUntil: 'networkidle'
    });
    const original = page.getByRole('link', { name: 'Château Journey', exact: true });
    await expect(original).toHaveCount(0);
    const scan = async (value: string) => {
        await page.locator('#barcode').fill(value);
        await page.locator('#barcode').press('Enter');
    };
    // A code can change in another tab and the bottle can leave the cellar between scans.
    const changedCode = 'NEW-4321';
    await expect(
        await page.request.patch(`/api/bottles/${stale.id}`, {
            headers,
            data: { barcode: changedCode }
        })
    ).toBeOK();
    const staleDialog = page.getByRole('dialog');
    await scan(staleCode);
    await expect(staleDialog).toContainText(changedCode);
    await expect(staleDialog.getByRole('button', { name: 'Clear selection' })).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(await page.request.delete(`/api/bottles/${stale.id}`, { headers })).toBeOK();
    await scan(staleCode);
    await expect(staleDialog).toContainText(barcode);
    await expect(staleDialog).not.toContainText(changedCode);
    await expect(staleDialog.getByRole('button', { name: 'Clear selection' })).toHaveCount(0);
    await page.keyboard.press('Escape');
    await scan(barcode);
    await expect(page.getByRole('dialog')).toContainText(barcode);
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Next', exact: true }).first().click();
    await expect(original).toBeVisible();
    await expectAccessible(page);
    await page.getByRole('radio', { name: 'List', exact: true }).click();
    await expect.poll(() => query().get('view')).toBe('list');
    await expect.poll(() => query().get('page')).toBe('2');
    await expect(original).toBeVisible();
    await page.getByRole('button', { name: 'Previous', exact: true }).first().click();
    await expect(original).toHaveCount(0);
    await page.getByLabel('Search', { exact: true }).fill('Château Cancelled');
    await expect(page.getByRole('link', { name: 'Château Cancelled', exact: true })).toBeVisible();

    // A known zero leaves the unpriced list. Scanning the same bottle still selects it.
    const emptyWine = wines.find(({ definition }) => definition.name === 'Château Cancelled')!;
    const labelCode = 'VALUE-01234';
    await expect(
        await page.request.post('/api/bottles', {
            headers,
            data: {
                definitionId: emptyWine.definition.id,
                formatId: journey.bottles[0].formatId,
                barcode: labelCode
            }
        })
    ).toBeOK();
    await page.goto('/wines?search=Cancelled&valuation=missing&view=cards', {
        waitUntil: 'networkidle'
    });
    await page.getByRole('button', { name: '1 bottle', exact: true }).click();
    const details = page.getByRole('dialog', { name: /Château Cancelled/ });
    const tagged = details.getByRole('row').filter({ hasText: labelCode });
    await tagged.getByRole('checkbox').check();
    await tagged.getByRole('button', { name: 'Edit', exact: true }).click();
    const edit = page.getByRole('dialog', { name: 'Edit wine bottle' });
    await edit.getByLabel('Current value (€)').fill('0');
    await edit.getByRole('button', { name: 'Update bottle' }).click();
    await expect(details).toContainText('No bottles found with current filters');
    await expect(details.getByRole('button', { name: 'Clear selection' })).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(details).toBeHidden();
    await expect(page.getByRole('link', { name: 'Château Cancelled', exact: true })).toHaveCount(0);
    await scan(labelCode);
    await expect(tagged.getByRole('checkbox')).toBeChecked();
    await expectAccessible(page);

    // The list holds only the start of a long description: the forms load the whole wine, say so
    // when they cannot, and never save the text as the list cuts it.
    await page.keyboard.press('Escape');
    const text = 'Cèdre et violette. '.repeat(40).trim();
    const created = await page.request.post('/api/definitions', {
        headers,
        data: { name: 'Clos Bavard', appellationId, typeId, colorId, description: text }
    });
    await expect(created).toBeOK();
    const { id: wordyId } = await created.json();
    const wordy = async () =>
        (await (await page.request.get('/api/definitions')).json()).filter(
            ({ name }: { name: string }) => name.startsWith('Clos Bavard')
        );
    const wordyData = `**/wines/${wordyId}/**`;
    await page.goto('/wines?search=Bavard&view=cards', { waitUntil: 'networkidle' });
    await expect(page.getByText(/^Cèdre et violette\..*…$/)).toBeVisible();
    const editWine = page.getByRole('button', { name: 'Edit wine', exact: true });
    const wineForm = page.getByRole('dialog', { name: 'Edit wine' });
    await page.route(wordyData, (route) => route.abort(), { times: 1 });
    await editWine.click();
    await expect(page.getByText('This wine could not be loaded')).toBeVisible();
    await expectAccessible(page);
    await expect(wineForm).toHaveCount(0);

    // Closing the dialog of a slow answer, or going elsewhere before it, opens no form later.
    const hold = async () => {
        const held = Promise.withResolvers<void>();
        await page.route(
            wordyData,
            async (route) => {
                await held.promise;
                await route.continue();
            },
            { times: 1 }
        );
        const answered = page.waitForResponse(wordyData);
        return async () => {
            held.resolve();
            await (await answered).finished();
            await page.waitForLoadState('networkidle');
        };
    };
    let answer = await hold();
    await editWine.click();
    await expect(wineForm).toContainText('Loading');
    await page.keyboard.press('Escape');
    await answer();
    await expect(wineForm).toHaveCount(0);
    // A slow answer leaves the focus where a quick one does.
    answer = await hold();
    await editWine.click();
    await expect(wineForm).toContainText('Loading');
    await answer();
    await expect(wineForm.getByLabel('Wine name')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(wineForm).toHaveCount(0);
    answer = await hold();
    // In one go: after 200 ms, the dialog of the slow answer would cover the other button.
    await page.evaluate(() => {
        const click = (label: string) =>
            document.querySelector<HTMLElement>(`button[aria-label="${label}"]`)!.click();
        click('Edit wine');
        click('Add bottle of this wine');
    });
    await expect(page.getByRole('dialog', { name: 'Add wine bottle' })).toBeVisible();
    await answer();
    await expect(wineForm).toHaveCount(0);
    await page.keyboard.press('Escape');

    // Nor does a failed answer say so on the page the user went to.
    const failed = Promise.withResolvers<void>();
    await page.route(
        wordyData,
        async (route) => {
            await failed.promise;
            await route.abort();
        },
        { times: 1 }
    );
    await page.evaluate(() => {
        document.querySelector<HTMLElement>('button[aria-label="Edit wine"]')!.click();
        document.querySelector<HTMLElement>('nav a[href="/statistics"]')!.click();
    });
    await expect(page).toHaveURL(/\/statistics$/);
    const refused = page.waitForEvent('requestfailed');
    failed.resolve();
    await refused;
    await page.goBack();
    await expect(editWine).toBeVisible();
    await expect(page.getByText('This wine could not be loaded')).toHaveCount(0);
    await expect(wineForm).toHaveCount(0);

    // A double click, before any answer
    await editWine.evaluate((button: HTMLElement) => {
        button.click();
        button.click();
    });
    await expect(wineForm).toHaveCount(1);
    await expect(wineForm.getByLabel('Description')).toHaveValue(text);
    await expect(wineForm.getByLabel('Wine name')).toBeFocused();
    await wineForm.getByLabel('Wine name').fill('Clos Bavard Renamed');
    await wineForm.getByRole('button', { name: 'Update wine' }).click();
    await expect(wineForm).toBeHidden();
    expect(await wordy()).toMatchObject([{ name: 'Clos Bavard Renamed', description: text }]);

    await page.goto('/wines?search=Bavard&view=list', { waitUntil: 'networkidle' });
    // In one press: down on the button, up on the item
    await page.getByRole('button', { name: 'More actions' }).hover();
    await page.mouse.down();
    await page.getByRole('menuitem', { name: 'Edit wine' }).hover();
    await page.mouse.up();
    await expect(wineForm.getByLabel('Wine name')).toHaveValue('Clos Bavard Renamed');
    await page.keyboard.press('Escape');
    await expect(wineForm).toHaveCount(0);
    await page.getByRole('button', { name: 'More actions' }).click();
    await expect(page.getByRole('menuitem', { name: 'Duplicate wine' })).toBeVisible();
    await expectAccessible(page);
    await page.getByRole('menuitem', { name: 'Duplicate wine' }).click();
    const copy = page.getByRole('dialog', { name: 'Duplicate wine' });
    await copy.getByLabel('Wine name').fill('Clos Bavard Copy');
    await copy.getByRole('button', { name: 'Duplicate wine' }).click();
    await expect(copy).toBeHidden();
    expect((await wordy()).map((w: { description: string }) => w.description)).toEqual([
        text,
        text
    ]);

    // The bulk entry finds a bottle of any wine, whatever the search. Without a network, the
    // check says so and keeps the codes, which cannot change while it runs.
    const bulk = page.getByRole('dialog', { name: 'Bulk entry' });
    const typed = `${barcode}\n${barcode}\nNO-SUCH-CODE`;
    const lookup = '**/api/bottles?barcode=*';
    const offline = Promise.withResolvers<void>();
    await page.route(
        lookup,
        async (route) => {
            await offline.promise;
            await route.abort();
        },
        { times: 1 }
    );
    await page.getByRole('button', { name: 'Bulk entry' }).click();
    await bulk.getByRole('textbox').fill(typed);
    await bulk.getByRole('button', { name: 'Check' }).click();
    await expect(bulk.getByRole('textbox')).toBeDisabled();
    // Closing gives up a check without an answer: the codes are there to check again.
    await page.keyboard.press('Escape');
    await expect(bulk).toHaveCount(0);
    await page.getByRole('button', { name: 'Bulk entry' }).click();
    await expect(bulk.getByRole('textbox')).toBeEnabled();
    const gone = page.waitForEvent('requestfailed');
    offline.resolve();
    await gone;
    await page.route(lookup, (route) => route.abort(), { times: 1 });
    await bulk.getByRole('button', { name: 'Check' }).click();
    // Only this one: the failure of the check given up is not shown.
    await expect(page.getByText('The server could not be reached')).toHaveCount(1);
    await expect(bulk.getByRole('textbox')).toHaveValue(typed);
    await bulk.getByRole('button', { name: 'Check' }).click();
    await expect(bulk).toContainText('Château Journey');
    await expect(bulk).toContainText('Not found');
    await expect(bulk).toContainText('Already in the list');
    await expectAccessible(page);
    await bulk.getByRole('button', { name: /^Take out of cellar/ }).click();
    await bulk.getByRole('button', { name: /^Take 1 bottle/ }).click();
    await expect(bulk).toBeHidden();
    const [taken] = await (await page.request.get(`/api/bottles?barcode=${barcode}`)).json();
    expect(taken.availability).toBe('out_of_cellar');

    // A visitor can retry a failed lookup. Closing a slow one and scanning another wine
    // must not let the late response replace the second wine's bottles.
    await page.context().clearCookies();
    await page.goto('/wines?search=Cancelled&view=list', { waitUntil: 'networkidle' });
    const journeyData = `**/wines/${id}/**`;
    await page.route(journeyData, (route) => route.abort(), { times: 1 });
    await scan(barcode);
    await expect(page.getByRole('dialog').getByRole('alert')).toContainText('could not be loaded');
    await expectAccessible(page);
    await page.keyboard.press('Escape');

    const release = Promise.withResolvers<void>();
    await page.route(
        journeyData,
        async (route) => {
            await release.promise;
            await route.continue();
        },
        { times: 1 }
    );
    await scan(barcode);
    await expect(page.getByRole('dialog')).toContainText('Loading bottles');
    await page.keyboard.press('Escape');
    await scan(labelCode);
    await expect(tagged.getByRole('checkbox')).toBeChecked();
    const response = page.waitForResponse(journeyData);
    release.resolve();
    await (await response).finished();
    await page.waitForLoadState('networkidle');
    await expect(tagged.getByRole('checkbox')).toBeChecked();

    await details.getByRole('button', { name: 'Château Cancelled', exact: true }).click();
    await expect(page).toHaveURL(`/wines/${emptyWine.definition.id}`);
});

// Runs after the journey above, on the same server, whose cellar it reads.
test('check the accessibility of the pages that no other journey checks, with the wines of the first', async ({
    page
}) => {
    await logIn(page);
    const wines: {
        definition: Record<'id' | 'name' | 'appellationId' | 'typeId' | 'colorId', string>;
    }[] = await (await page.request.get('/api/wines')).json();
    const definition = wines.find((wine) => wine.definition.name === 'Château Journey')?.definition;
    if (!definition)
        throw new Error('Run the whole file: this journey needs the wines of the first');
    // The shortage page lists the wines under their target.
    const { appellationId, typeId, colorId } = definition;
    await expect(
        await page.request.post('/api/definitions', {
            headers: { Origin: new URL(page.url()).origin },
            data: { name: 'Clos Short', appellationId, typeId, colorId, targetQuantity: 6 }
        })
    ).toBeOK();
    await page.goto('/producers', { waitUntil: 'networkidle' });
    const producer = page.getByRole('link', { name: 'Domaine du Voyage' });
    const producerPath = (await producer.getAttribute('href'))!;

    // A path, a text that shows its data, then the buttons that each open a dialog.
    const pages: [string, string, ...string[]][] = [
        ['/producers', 'Domaine du Voyage', 'New producer'],
        [producerPath, 'Clos Wished'],
        [`/wines/${definition.id}`, 'Main photo'],
        ['/out-of-cellar', 'Château Journey'],
        ['/purchases/shortage', 'Clos Short'],
        ['/statistics', 'Domaine du Voyage'],
        ['/barcode', 'Barcode'],
        ['/preferences', 'Default wine list view'],
        ['/admin/settings', 'Barcode settings', 'Change session timeout', 'Change access code'],
        ['/admin/images', 'Rename', 'Rename', 'Delete image'],
        ['/admin/data/producers', 'Domaine du Voyage', 'Edit'],
        ['/admin/data/wines', 'Château Journey'],
        ['/no-such-page', 'Back to']
    ];
    for (const [path, text, ...buttons] of pages) {
        await page.goto(path, { waitUntil: 'networkidle' });
        await expect(page.getByRole('main').getByText(text).first()).toBeVisible();
        await expectAccessible(page);
        for (const name of buttons) {
            await page.getByRole('main').getByRole('button', { name }).first().click();
            await expect(page.getByRole('dialog')).toBeVisible();
            await expectAccessible(page);
            await page.keyboard.press('Escape');
            await expect(page.getByRole('dialog')).toBeHidden();
        }
    }

    // The menus: under a section of the top bar, then behind the button of a phone.
    const menu = page.getByRole('navigation', { name: 'Menu' });
    await menu.getByRole('link', { name: 'Cellar', exact: true }).hover();
    await expect(menu.getByRole('link', { name: 'My wines' })).toBeVisible();
    await expectAccessible(page, { phone: false });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole('button', { name: 'Menu' }).click();
    await expect(menu.getByRole('link', { name: 'My wines' })).toBeVisible();
    await expectAccessible(page, { phone: false });
});

test('leave the wine list during a check of the bulk entry, whose failure does not show on the next page', async ({
    page
}) => {
    await logIn(page);
    await addWine(page, 'Clos Quitté', 1);
    await openFromMenu(page, 'Cellar', 'Storage');
    // The name of a section opens its first page
    await page
        .getByRole('navigation', { name: 'Menu' })
        .getByRole('link', { name: 'Cellar', exact: true })
        .click();
    // Not one that another journey drank: the check would find it without asking the server
    const bottles = await (await page.request.get('/api/bottles')).json();
    const { barcode } = bottles.find(
        (bottle: { definition: { name: string } }) => bottle.definition.name === 'Clos Quitté'
    );
    const leaving = Promise.withResolvers<void>();
    await page.route('**/api/bottles?barcode=*', async (route) => {
        await leaving.promise;
        await route.abort();
    });
    const bulk = page.getByRole('dialog', { name: 'Bulk entry' });
    await page.getByRole('button', { name: 'Bulk entry' }).click();
    await bulk.getByRole('textbox').fill(barcode);
    await bulk.getByRole('button', { name: 'Check' }).click();
    await expect(bulk.getByRole('textbox')).toBeDisabled();
    await page.goBack();
    await expect(page.getByRole('heading', { name: 'Storage management' })).toBeVisible();
    await expect(bulk).toHaveCount(0);

    const failed = page.waitForEvent('requestfailed');
    leaving.resolve();
    await failed;
    // Time for a message to show, not to go: it stays for 5 seconds
    await page.evaluate(() => new Promise((done) => setTimeout(done, 200)));
    expect(await page.getByText('The server could not be reached').count()).toBe(0);
});
