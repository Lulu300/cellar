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
        const sent = answerRequests(
            appellations(),
            created(),
            Response.json([noted, ofWine]),
            Response.json({})
        );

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

    it('says when the wish was removed meanwhile, and still shows the wine', async () => {
        await showPage(noted);
        const sent = answerRequests(
            appellations(),
            created(),
            Response.json([]),
            apiRefusal(404, 'not_found')
        );

        await createWine('Barolo du Test');
        await saveWine.click();

        await expect.element(toast(/This item no longer exists/)).toBeVisible();
        await expect.poll(() => navigation.invalidate).toHaveBeenCalledWith(CELLAR);
        expect(sent.at(-1)).toMatchObject({ method: 'PUT', url: '/api/wishes/noted' });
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
                Response.json([noted, other]),
                Response.json({})
            );
            await createWine('Barolo du Test');
            await saveWine.click();
            await wineForm.getByRole('button', { name: 'Cancel' }).click();
            await expect.element(wineForm).not.toBeInTheDocument();
            await page.getByRole('button', { name: 'Create the wine: Rioja du Test' }).click();
            await wineName.fill('Rioja du Test 2020');
            late.resolve(created());
            await expect.poll(() => sent).toHaveLength(5);
            // A form that closed with it would do so before the next frame.
            await new Promise(requestAnimationFrame);
            return sent[4];
        }

        it('goes to its own wish', async () => {
            expect(await saveLate()).toEqual({
                method: 'PUT',
                url: '/api/wishes/noted',
                body: { definitionId: 'barolo', quantity: 3, note: 'Seen at the fair' }
            });
        });

        it('leaves the form of the second wish open, with what was typed', async () => {
            await saveLate();

            await expect.element(wineName, { timeout: 500 }).toHaveValue('Rioja du Test 2020');
        });
    });

    // BUG-62: the wish got back the quantity and the note that it had when the form was opened.
    it('keeps the quantity and note changed since the form of its wine was opened', async () => {
        await showPage(noted);
        const late = Promise.withResolvers<Response>();
        const sent = answerRequests(
            appellations(),
            late.promise,
            Response.json({}),
            Response.json([other, { ...noted, quantity: 6, note: 'Seen again' }]),
            Response.json({})
        );
        await createWine('Barolo du Test');
        await saveWine.click();
        await wineForm.getByRole('button', { name: 'Cancel' }).click();
        await expect.element(wineForm).not.toBeInTheDocument();
        await page.getByRole('button', { name: 'Edit the wish Barolo du Test' }).click();
        const dialog = page.getByRole('dialog', { name: 'Edit the wish' });
        await dialog.getByRole('spinbutton', { name: 'Planned quantity' }).fill('6');
        await dialog.getByRole('textbox', { name: 'Notes' }).fill('Seen again');
        await dialog.getByRole('button', { name: 'Save' }).click();
        await expect.element(dialog).not.toBeInTheDocument();
        late.resolve(created());

        await expect.poll(() => navigation.invalidate).toHaveBeenCalledWith(CELLAR);
        expect(sent.at(-1)).toEqual({
            method: 'PUT',
            url: '/api/wishes/noted',
            body: { definitionId: 'barolo', quantity: 6, note: 'Seen again' }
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

    // BUG-62: the edit made it a wish for a name again.
    it('saves the edit of a wish that got its wine meanwhile as a wish for that wine', async () => {
        const props = await showPage(noted, other);
        const sent = answerRequests(Response.json({}));
        const dialog = page.getByRole('dialog', { name: 'Edit the wish' });

        await page.getByRole('button', { name: 'Edit the wish Barolo du Test' }).click();
        await dialog.getByRole('textbox', { name: 'Notes' }).fill('Seen again');
        props.data = { ...props.data, wishes: [{ ...ofWine, id: 'noted' }, other] };
        await expect.element(dialog.getByText('Clos du Test')).toBeVisible();
        await dialog.getByRole('button', { name: 'Save' }).click();

        await expect.element(dialog).not.toBeInTheDocument();
        expect(sent).toEqual([
            {
                method: 'PUT',
                url: '/api/wishes/noted',
                body: { definitionId: 'clos', quantity: 3, note: 'Seen again' }
            }
        ]);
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

    it.each([
        ['saved', Response.json({}), 'Edit the wish: saved'],
        ['refused', apiRefusal(404, 'not_found'), 'Edit the wish: This item no longer exists.']
    ])(
        'tells that a wish was %s once its dialog is closed, and leaves that of a second wish',
        async (_, answer, told) => {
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
            late.resolve(answer);

            await expect.element(toast(told)).toBeVisible();
            await expect.element(note).toHaveValue('For the winter');
            await expect.element(dialog.getByRole('button', { name: 'Save' })).toBeEnabled();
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
