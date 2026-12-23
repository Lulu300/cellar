import type { ComponentProps } from 'svelte';
import { describe, expect, it } from 'vitest';
import { page } from 'vitest/browser';
import { CELLAR, WISHLIST } from '#lib/shared/dependencies.js';
import { show, toast } from '../../../test/browser/render.svelte';
import { actionSuccess, answerRequests, apiRefusal } from '../../../test/browser/requests';
import { navigation, page as appPage } from '../../../test/browser/sveltekit.svelte';
import WishlistPage from './+page.svelte';

type PageData = ComponentProps<typeof WishlistPage>['data'];
type Wish = PageData['wishes'][number];

const noted = {
    id: 'noted',
    text: 'Barolo du Test',
    wine: null,
    note: 'Seen at the fair',
    quantity: 3,
    imageId: 'label',
    imageUrl: '/uploads/wines/label.jpg'
} as Wish;
const other = { ...noted, id: 'other', text: 'Rioja du Test', note: 'For the summer', quantity: 1 };
const ofWine = {
    ...noted,
    id: 'of-wine',
    text: null,
    imageId: null,
    imageUrl: null,
    quantity: null,
    note: null,
    wine: {
        id: 'clos',
        name: 'Clos du Test',
        producer: 'Domaine du Test',
        appellation: 'Chinon',
        region: 'Loire',
        country: null,
        imageUrl: null,
        inCellar: 2
    }
} as unknown as Wish;

function showPage(...wishes: Wish[]) {
    appPage.data = {
        ...appPage.data,
        references: {
            ...appPage.data.references,
            wineTypes: [{ id: 'still', name: 'Still' }],
            wineColors: [{ id: 'red', name: 'Red' }]
        }
    };
    return show(WishlistPage, {
        params: {},
        data: { ...appPage.data, wishes, wines: [] } as unknown as PageData,
        form: undefined
    } as unknown as ComponentProps<typeof WishlistPage>);
}

const card = (name: string) => page.getByRole('listitem').filter({ hasText: name });
const question = page.getByRole('dialog', { name: 'Confirm' });
const wineForm = page.getByRole('dialog', { name: 'Add wine' });
const wineName = wineForm.getByRole('textbox', { name: 'Wine name *' });
const saveWine = wineForm.getByRole('button', { name: 'Save wine' });

const appellations = () =>
    Response.json([
        {
            id: 'barolo',
            name: 'Barolo',
            regionId: 'piedmont',
            regionName: 'Piedmont',
            countryId: 'italy',
            countryName: 'Italy'
        }
    ]);

async function pick(field: string, name: string) {
    await wineForm.getByRole('combobox', { name: field }).fill(name);
    await page.getByRole('option', { name, exact: true }).click();
}

/** Opens the form of the wine of a wish and fills what it asks for beyond the name. */
async function createWine(wish: string) {
    await page.getByRole('button', { name: `Create the wine: ${wish}` }).click();
    await expect.element(wineName).toHaveValue(wish);
    await pick('Appellation *', 'Barolo');
    await pick('Type *', 'Still');
    await pick('Color *', 'Red');
}

const created = () => actionSuccess({ definition: { id: 'barolo', imageId: 'label' } });

describe('the wishlist page', () => {
    it('makes a noted wish a wish for the wine created from it', async () => {
        await showPage(noted, ofWine);
        const sent = answerRequests(appellations(), created(), Response.json({}));

        await createWine('Barolo du Test');
        await saveWine.click();

        await expect.element(wineForm).not.toBeInTheDocument();
        await expect.poll(() => navigation.invalidate).toHaveBeenCalledWith(CELLAR);
        expect(sent.at(-1)).toEqual({
            method: 'PUT',
            url: '/api/wishes/noted',
            body: { definitionId: 'barolo', quantity: 3, note: 'Seen at the fair' }
        });
    });

    it('says when the wish could not follow its wine, and still shows the wine', async () => {
        await showPage(noted);
        answerRequests(appellations(), created(), 'lost');

        await createWine('Barolo du Test');
        await saveWine.click();

        await expect.element(toast(/server could not be reached/)).toBeVisible();
        await expect.poll(() => navigation.invalidate).toHaveBeenCalledWith(CELLAR);
    });

    describe('a wine saved after its form was cancelled for that of another wish', () => {
        /** Saves the wine of the first wish, cancels, opens the form of the second, then answers. */
        async function saveLate() {
            await showPage(noted, other);
            const late = Promise.withResolvers<Response>();
            const sent = answerRequests(
                appellations(),
                late.promise,
                appellations(),
                Response.json({})
            );
            await createWine('Barolo du Test');
            await saveWine.click();
            await wineForm.getByRole('button', { name: 'Cancel' }).click();
            await expect.element(wineForm).not.toBeInTheDocument();
            await page.getByRole('button', { name: 'Create the wine: Rioja du Test' }).click();
            await wineName.fill('Rioja du Test 2020');
            late.resolve(created());
            await expect.poll(() => sent).toHaveLength(4);
            // The form closes with it, before the next frame.
            await new Promise(requestAnimationFrame);
            return sent[3];
        }

        // BUG-49: it goes to the wish whose form is open by then, which loses its name and photo.
        // Should the fix keep the form open until the answer, Cancel no longer closes it: these two
        // would then fail in saveLate(), and have to be written again.
        it.fails('goes to its own wish', async () => {
            expect(await saveLate()).toEqual({
                method: 'PUT',
                url: '/api/wishes/noted',
                body: { definitionId: 'barolo', quantity: 3, note: 'Seen at the fair' }
            });
        });

        it.fails('leaves the form of the second wish open, with what was typed', async () => {
            await saveLate();

            await expect.element(wineName, { timeout: 500 }).toHaveValue('Rioja du Test 2020');
        });
    });

    it('adds the bottles bought of a wish, then offers to remove it', async () => {
        await showPage(ofWine);
        appPage.data = {
            ...appPage.data,
            wishedWines: { clos: 'of-wine' },
            references: {
                ...appPage.data.references,
                wineFormats: [{ id: 'standard', name: '75 cl' }]
            }
        };
        const sent = answerRequests(
            Response.json([]),
            Response.json([]),
            Response.json({}),
            Response.json({ definitionId: 'clos', totalBottles: 0, locations: [] }),
            Response.json([]),
            apiRefusal(409, 'barcode_generation_off'),
            actionSuccess({ bottles: [{ id: 'new', definitionId: 'clos' }] })
        );

        await page.getByRole('button', { name: 'I bought some: Clos du Test' }).click();
        const dialog = page.getByRole('dialog', { name: 'Add wine bottle' });
        await dialog.getByRole('combobox', { name: 'Format *' }).click();
        await page.getByRole('option', { name: '75 cl' }).click();
        await dialog.getByRole('button', { name: 'Save bottle' }).click();

        await expect.element(question).toMatchTextContent('This wine is on your wishlist');
        expect(navigation.invalidate).toHaveBeenCalledExactlyOnceWith(CELLAR);
        expect(Object.fromEntries(sent.at(-1)?.body as URLSearchParams)).toMatchObject({
            definitionId: 'clos',
            formatId: 'standard'
        });
    });

    it('edits a wish in its dialog', async () => {
        await showPage(noted, other);
        const sent = answerRequests(Response.json({}));
        const dialog = page.getByRole('dialog', { name: 'Edit the wish' });

        await page.getByRole('button', { name: 'Edit the wish Rioja du Test' }).click();
        await dialog.getByRole('textbox', { name: 'Notes' }).fill('For the winter');
        await dialog.getByRole('button', { name: 'Save' }).click();

        await expect.element(dialog).not.toBeInTheDocument();
        expect(sent[0].url).toBe('/api/wishes/other');
        expect(sent[0].body).toMatchObject({ text: 'Rioja du Test', note: 'For the winter' });
    });

    it('removes a wish once confirmed, and keeps it when refused', async () => {
        await showPage(noted, ofWine);
        const sent = answerRequests(
            apiRefusal(503, 'writes_held'),
            new Response(null, { status: 204 })
        );
        const remove = page.getByRole('button', { name: 'Remove Clos du Test from the wishlist' });
        const confirm = question.getByRole('button', { name: 'Remove from the list' });

        await remove.click();
        await expect.element(question).toMatchTextContent('Remove Clos du Test from the wishlist?');
        await question.getByRole('button', { name: 'Cancel' }).click();
        await expect.element(question).not.toBeInTheDocument();
        expect(sent).toEqual([]);
        await remove.click();
        await confirm.click();
        await expect.element(toast(/A restore, an import or a wipe is in progress/)).toBeVisible();
        expect(navigation.invalidate).not.toHaveBeenCalled();
        await remove.click();
        await confirm.click();

        await expect.element(toast('Removed from the wishlist')).toBeVisible();
        expect(navigation.invalidate).toHaveBeenCalledExactlyOnceWith(WISHLIST);
        expect(sent[1]).toMatchObject({ method: 'DELETE', url: '/api/wishes/of-wine' });
    });

    // BUG-50: the late answer closes the dialog, now that of another wish. Should the fix keep the
    // dialog open until the answer, Cancel no longer closes it, and this has to be written again.
    it.fails(
        'keeps the dialog of a second wish open when the first one is saved late',
        async () => {
            await showPage(noted, other);
            const late = Promise.withResolvers<Response>();
            answerRequests(late.promise);
            const dialog = page.getByRole('dialog', { name: 'Edit the wish' });
            const note = dialog.getByRole('textbox', { name: 'Notes' });

            await page.getByRole('button', { name: 'Edit the wish Barolo du Test' }).click();
            await dialog.getByRole('button', { name: 'Save' }).click();
            await dialog.getByRole('button', { name: 'Cancel' }).click();
            await expect.element(dialog).not.toBeInTheDocument();
            await page.getByRole('button', { name: 'Edit the wish Rioja du Test' }).click();
            await note.fill('For the winter');
            late.resolve(Response.json({}));
            await expect.poll(() => navigation.invalidate).toHaveBeenCalled();
            // The dialog closes right after, before the next frame.
            await new Promise(requestAnimationFrame);

            await expect.element(note, { timeout: 500 }).toHaveValue('For the winter');
        }
    );

    it('describes a wish by its wine, or by the name noted', async () => {
        await showPage(noted, ofWine);

        await expect.element(card('Barolo du Test')).toMatchTextContent('Not in your cellar yet');
        await expect.element(card('Barolo du Test')).toMatchTextContent('3 bottles to buy');
        await expect
            .element(card('Barolo du Test').getByRole('img'))
            .toHaveAttribute('src', '/uploads/thumbs/label.jpg');
        const wine = card('Clos du Test');
        await expect.element(wine).toMatchTextContent('Domaine du Test • Chinon • Loire');
        await expect.element(wine).toMatchTextContent('2 bottles in the cellar');
        await expect.element(wine.getByRole('link')).toHaveAttribute('href', '/wines/clos');
        await expect.element(wine.getByRole('img')).not.toBeInTheDocument();
    });

    it('only shows the wishes to a visitor', async () => {
        appPage.data = { ...appPage.data, authenticated: false };
        await showPage(noted, ofWine);

        await expect.element(card('Clos du Test')).toBeVisible();
        expect(page.getByRole('button').elements()).toEqual([]);
        await expect.element(page.getByRole('form')).not.toBeInTheDocument();
    });

    it('says how to start an empty list, to those who can', async () => {
        await showPage();

        await expect.element(page.getByText('Your wishlist is empty')).toBeVisible();
        await expect.element(page.getByText(/^Add a wine with the field above/)).toBeVisible();
    });
});
