import type { ComponentProps } from 'svelte';
import { describe, expect, it } from 'vitest';
import { page } from 'vitest/browser';
import { CELLAR } from '#lib/shared/dependencies.js';
import { show, toast } from '../../../test/browser/render.svelte';
import { actionSuccess, answerRequests, apiRefusal } from '../../../test/browser/requests';
import { navigation, page as appPage } from '../../../test/browser/sveltekit.svelte';
import ShortagePage from './+page.svelte';

type PageData = ComponentProps<typeof ShortagePage>['data'];
type Wine = PageData['shortageData'][number];

const wine = (name: string, fields: Partial<Wine> = {}) =>
    ({
        id: name.toLowerCase(),
        name,
        producer: 'Domaine du Test',
        appellation: 'Chinon',
        region: 'Loire',
        country: 'France',
        color: 'Red',
        type: 'Still',
        imageId: null,
        currentCount: 1,
        targetQuantity: 6,
        shortage: 5,
        shortagePercentage: 83,
        fulfillmentPercentage: 17,
        minPrice: null,
        maxPrice: null,
        avgPrice: null,
        ...fields
    }) as unknown as Wine;

function showPage(...shortageData: Wine[]) {
    return show(ShortagePage, {
        params: {},
        data: {
            ...appPage.data,
            shortageData,
            imageUrls: new Map([['label', '/uploads/wines/label.jpg']])
        } as unknown as PageData,
        form: undefined
    } as unknown as ComponentProps<typeof ShortagePage>);
}

const addBottle = page.getByRole('button', { name: 'Add bottle' });

describe('the shortage page', () => {
    it.for([
        [80, 'Critical priority'],
        [79, 'High priority'],
        [50, 'High priority'],
        [49, 'Medium priority'],
        [25, 'Medium priority'],
        [24, 'Low priority']
    ] as const)('gives a wine %i %% short its urgency', async ([shortagePercentage, urgency]) => {
        await showPage(wine('Clos', { shortagePercentage }));

        await expect.element(page.getByText(/priority$/)).toHaveTextContent(urgency);
    });

    it('adds up what is missing, and shows how far each wine is', async () => {
        await showPage(
            wine('Clos', { imageId: 'label', minPrice: 10, maxPrice: 20, avgPrice: 15 }),
            wine('Barolo', { shortage: 1, fulfillmentPercentage: 50 })
        );

        await expect.element(page.getByText('2 wines need attention')).toBeVisible();
        await expect.element(page.getByText('+5 bottles')).toBeVisible();
        await expect.element(page.getByText(/€10.*€20/)).toBeVisible();
        const total = (label: string) => page.getByText(label).element().parentElement!;
        await expect.element(total('Total bottles needed')).toMatchTextContent(/^6 /);
        await expect.element(total('Average fulfillment')).toMatchTextContent(/^34% /);
        await expect
            .element(page.getByRole('img', { name: 'Clos' }))
            .toHaveAttribute('src', '/uploads/thumbs/label.jpg');
        await expect.element(page.getByRole('img', { name: 'Barolo' })).not.toBeInTheDocument();
    });

    it('loads no image once they are turned off', async () => {
        localStorage.setItem('wine-cellar-show-images', 'false');
        dispatchEvent(new StorageEvent('storage'));

        await showPage(wine('Clos', { imageId: 'label' }));

        await expect.element(page.getByRole('link', { name: 'Clos' })).toBeVisible();
        await expect.element(page.getByRole('img')).not.toBeInTheDocument();
    });

    it('gives the focus to the page once the target of a wine is removed', async () => {
        await showPage(wine('Clos'));
        const sent = answerRequests(Response.json({ targetQuantity: 6 }), Response.json({}));

        await page.getByRole('button', { name: 'Remove the target quantity of Clos' }).click();

        await expect.element(toast('Clos: target quantity of 6 bottles removed')).toBeVisible();
        await expect.element(page.getByText(/^Wines that need restocking/)).toHaveFocus();
        expect(navigation.invalidate).toHaveBeenCalledExactlyOnceWith(CELLAR);
        expect(sent[1]).toMatchObject({ method: 'PUT', url: '/api/definitions/clos' });
    });

    it('adds a bottle of the wine, then reloads', async () => {
        await showPage(wine('Barolo'), wine('Clos'));
        appPage.data = {
            ...appPage.data,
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

        await addBottle.last().click();
        const dialog = page.getByRole('dialog', { name: 'Add wine bottle' });
        await dialog.getByRole('combobox', { name: 'Format *' }).click();
        await page.getByRole('option', { name: '75 cl' }).click();
        await dialog.getByRole('button', { name: 'Save bottle' }).click();

        await expect.element(dialog).not.toBeInTheDocument();
        expect(Object.fromEntries(sent.at(-1)?.body as URLSearchParams)).toMatchObject({
            definitionId: 'clos',
            formatId: 'standard'
        });
        expect(navigation.invalidate).toHaveBeenCalledExactlyOnceWith(CELLAR);
    });

    it('asks a visitor to log in before adding a bottle', async () => {
        appPage.data = { ...appPage.data, authenticated: false };
        await showPage(wine('Clos'));

        await addBottle.click();

        await expect.element(toast('Please log in to add bottles')).toBeVisible();
        await expect.element(page.getByRole('dialog')).not.toBeInTheDocument();
    });

    it('says that every wine is stocked up', async () => {
        await showPage();

        await expect.element(page.getByRole('heading', { name: /^All stocked up/ })).toBeVisible();
        await expect.element(page.getByText('Total bottles needed')).not.toBeInTheDocument();
    });
});
