import type { ComponentProps } from 'svelte';
import { describe, expect, it } from 'vitest';
import { page } from 'vitest/browser';
import { CELLAR } from '#lib/shared/dependencies.js';
import { show, toast } from '../../../test/browser/render.svelte';
import { actionSuccess, answerRequests, apiRefusal } from '../../../test/browser/requests';
import { navigation, page as appPage } from '../../../test/browser/sveltekit.svelte';
import WinePage from './+page.svelte';

type PageData = ComponentProps<typeof WinePage>['data'];
type Bottle = PageData['bottles'][number];

const wine = {
    id: 'clos',
    name: 'Clos du Test',
    producerId: 'estate',
    producer: 'Domaine du Test',
    appellationId: 'chinon',
    appellation: {
        id: 'chinon',
        name: 'Chinon',
        region: { id: 'loire', name: 'Loire', country: { id: 'france', name: 'France' } }
    },
    classificationId: null,
    classification: 'Grand cru',
    typeId: 'still',
    type: 'Still',
    colorId: 'red',
    color: 'Red',
    colorHex: '#7b1e2b',
    website: 'https://estate.example',
    description: 'By the river',
    imageId: null,
    rating: 4,
    targetQuantity: 6,
    grapeVarieties: ['Cabernet franc', 'Merlot']
};
const bottle = (id: string, fields: object = {}) =>
    ({
        id,
        definitionId: 'clos',
        definition: wine,
        formatId: 'standard',
        format: '75 cl',
        originId: null,
        origin: null,
        vintage: 2015,
        optimum: null,
        drinkFrom: null,
        drinkBefore: null,
        purchasePrice: null,
        purchaseDate: null,
        currentValue: null,
        currentValueDate: null,
        storageCaseId: null,
        storageCase: null,
        notes: `Note of ${id}`,
        barcode: null,
        availability: 'available',
        consumedDate: null,
        ...fields
    }) as unknown as Bottle;

const stored = bottle('stored', {
    storageCaseId: 'rack',
    storageCase: { id: 'rack', name: 'Rack1' },
    barcode: 'TEST001'
});
const out = bottle('out', { availability: 'out_of_cellar', vintage: 2020 });
const drunk = (id: string, day: string) =>
    bottle(id, { availability: 'consumed', consumedDate: new Date(day) });

function showPage(fields: object = {}) {
    return show(WinePage, {
        params: { id: 'clos' },
        data: {
            ...appPage.data,
            wineDefinition: wine,
            bottles: [stored, out],
            photos: [],
            inShortage: true,
            ...fields
        } as unknown as PageData,
        form: undefined
    } as unknown as ComponentProps<typeof WinePage>);
}

const button = (name: string) => page.getByRole('button', { name });
const notes = () =>
    page
        .getByText(/^Notes: Note of/)
        .elements()
        .map((note) => note.textContent);

/** What the form of a new bottle of this wine loads. */
const formLoads = () => [
    Response.json([]),
    Response.json([]),
    Response.json({}),
    Response.json({ definitionId: 'clos', totalBottles: 0, locations: [] }),
    Response.json([
        {
            id: 'clos',
            name: 'Clos du Test',
            producer: null,
            color: 'Red',
            appellationName: 'Chinon'
        }
    ]),
    apiRefusal(409, 'barcode_generation_off')
];

describe('the bottles of the page of a wine', () => {
    it('change their status one by one', async () => {
        await showPage();
        const sent = answerRequests(Response.json({ bottles: [] }));

        await button('Out').click();
        const dialog = page.getByRole('dialog', { name: 'Change the status of 1 bottle' });
        await dialog.getByRole('combobox', { name: 'Change status to:' }).click();
        await page.getByRole('option', { name: 'Available' }).click();
        await dialog.getByRole('button', { name: 'Confirm' }).click();

        await expect.element(toast('1 bottle updated')).toBeVisible();
        await expect.element(dialog).not.toBeInTheDocument();
        expect(navigation.invalidate).toHaveBeenCalledExactlyOnceWith(CELLAR);
        expect(sent[0].body).toEqual({ ids: ['out'], changes: { availability: 'available' } });
    });

    it('close their dialog and reload when the bottle was deleted elsewhere', async () => {
        await showPage();
        answerRequests(apiRefusal(404, 'not_found', { ids: ['stored'] }));

        await button('Available').click();
        await button('Confirm').click();

        await expect.element(toast(/This bottle no longer exists/)).toBeVisible();
        await expect.element(page.getByRole('dialog')).not.toBeInTheDocument();
        expect(navigation.invalidate).toHaveBeenCalledExactlyOnceWith(CELLAR);
    });

    it.for([
        ['+ Add bottle', 'Add wine bottle', ''],
        ['Duplicate this bottle', 'Duplicate wine bottle', '2015']
    ])('open "%s" for the same wine', async ([action, title, vintage]) => {
        await showPage({ bottles: [stored] });
        answerRequests(...formLoads());

        await button(action).click();

        const dialog = page.getByRole('dialog', { name: title });
        await expect
            .element(dialog.getByRole('combobox', { name: 'Wine *' }))
            .toHaveValue('Clos du Test');
        await expect
            .element(dialog.getByRole('textbox', { name: 'Vintage (year)' }))
            .toHaveValue(vintage);
    });

    it('are edited, then reload', async () => {
        await showPage({ bottles: [stored] });
        const [cases, containers, occupancy, , names] = formLoads();
        const sent = answerRequests(
            cases,
            containers,
            occupancy,
            names,
            actionSuccess({ bottles: [{ id: 'stored', definitionId: 'clos' }] })
        );

        await button('Edit this bottle').click();
        const dialog = page.getByRole('dialog', { name: 'Edit wine bottle' });
        await dialog.getByRole('textbox', { name: 'Vintage (year)' }).fill('2016');
        await dialog.getByRole('button', { name: 'Update bottle' }).click();

        await expect.element(dialog).not.toBeInTheDocument();
        expect(navigation.invalidate).toHaveBeenCalledExactlyOnceWith(CELLAR);
        expect(Object.fromEntries(sent.at(-1)?.body as URLSearchParams)).toEqual({
            id: 'stored',
            vintage: '2016'
        });
    });

    it('show when they were drunk, the last first, once asked for', async () => {
        await showPage({
            bottles: [
                stored,
                drunk('first', '2024-05-01'),
                { ...drunk('unknown', ''), consumedDate: null },
                drunk('last', '2025-12-24')
            ]
        });

        await expect.element(page.getByText('1 bottle in stock')).toBeVisible();
        await expect.element(page.getByText('Consumed bottles (3)')).toBeVisible();
        await button('Show consumed').click();
        await expect.element(page.getByText('Consumed on Dec 24, 2025')).toBeVisible();
        expect(notes()).toEqual([
            'Notes: Note of stored',
            'Notes: Note of last',
            'Notes: Note of first',
            'Notes: Note of unknown'
        ]);
        await expect.element(page.getByText('Consumed (no date)')).toBeVisible();
        await button('Hide stock').click();
        await expect.poll(notes).toHaveLength(3);
        await button('Hide consumed').click();

        await expect.poll(notes).toEqual([]);
    });

    it('say that there is none', async () => {
        await showPage({ bottles: [] });

        await button('Show consumed').click();

        await expect.element(page.getByText('No bottles of this wine in stock.')).toBeVisible();
        await expect.element(page.getByText(/^No consumed bottles yet/)).toBeVisible();
        await expect.element(page.getByText('Storage locations')).not.toBeInTheDocument();
    });

    it('show their label', async () => {
        await showPage({ bottles: [stored] });

        await button('View barcode/QR code').click();

        const dialog = page.getByRole('dialog');
        await expect.element(dialog.getByRole('img', { name: 'TEST001' })).toBeVisible();
        await dialog.getByRole('button', { name: 'Close' }).click();
        await expect.element(dialog).not.toBeInTheDocument();
    });

    // BUG-54: the button shows without a code too, and then does nothing.
    it.fails('offer their label only with a code', async () => {
        await showPage({ bottles: [stored, out] });

        await expect.element(page.getByText('2 bottles in stock')).toBeVisible();

        expect(button('View barcode/QR code').elements()).toHaveLength(1);
    });

    it('lead to their cases in the cellar, those in a case only', async () => {
        const props = await showPage();
        const link = page.getByRole('link', { name: 'Show in the cellar' });

        await expect.element(page.getByText('Rack1 (1)')).toBeVisible();
        await expect.element(link).toHaveAttribute('href', '/storage?wine=clos');
        props.data = {
            ...props.data,
            bottles: [{ ...stored, availability: 'out_of_cellar' }, bottle('loose')]
        } as PageData;

        await expect.element(page.getByText('N/A (1)')).toBeVisible();
        await expect.element(link).not.toBeInTheDocument();
    });
});

describe('the facts of the page of a wine', () => {
    it('give what is known of it', async () => {
        await showPage();

        for (const fact of [
            'Producer: Domaine du Test',
            'Vintage: 2015-2020',
            'Region: Loire',
            'Appellation: Chinon',
            'Country: France',
            'Rating: ★★★★☆',
            'Classification: Grand cru',
            'Target quantity: 6 bottles'
        ]) {
            await expect.element(page.getByText(fact, { exact: true })).toBeVisible();
        }
        await expect.element(page.getByText('By the river')).toBeVisible();
        await expect.element(page.getByText('Merlot')).toBeVisible();
        await expect
            .element(page.getByRole('link', { name: 'https://estate.example' }))
            .toHaveAttribute('href', 'https://estate.example/');
    });

    it('show a website that is not one as text, not as a link', async () => {
        await showPage({ wineDefinition: { ...wine, website: 'javascript:alert(1)' } });

        await expect.element(page.getByText('javascript:alert(1)')).toBeVisible();
        await expect
            .element(page.getByRole('link', { name: 'javascript:alert(1)' }))
            .not.toBeInTheDocument();
    });

    it('are edited in their dialog, then reload', async () => {
        await showPage();
        answerRequests(Response.json([]), actionSuccess({ definition: { id: 'clos' } }));

        await button('Edit wine').click();
        const dialog = page.getByRole('dialog', { name: 'Edit wine' });
        await dialog.getByRole('button', { name: 'Update wine' }).click();

        await expect.element(dialog).not.toBeInTheDocument();
        await expect.poll(() => navigation.invalidate).toHaveBeenCalledExactlyOnceWith(CELLAR);
    });

    it('lose the target quantity, the focus on the edit button', async () => {
        const props = await showPage();
        answerRequests(Response.json({ targetQuantity: 6 }), Response.json({}));
        const remove = button('Remove the target quantity of Clos du Test');
        navigation.invalidate.mockImplementationOnce(async () => {
            props.data = {
                ...props.data,
                wineDefinition: { ...props.data.wineDefinition, targetQuantity: null }
            };
        });

        await remove.click();

        await expect.element(remove).not.toBeInTheDocument();
        await expect.element(button('Edit wine')).toHaveFocus();
    });

    it('offer no change to a visitor, nor a target to remove for a wine in stock', async () => {
        const props = await showPage({
            bottles: [stored, { ...out, barcode: 'TEST002' }],
            inShortage: false
        });
        const names = () =>
            page
                .getByRole('button')
                .elements()
                .map((element) => element.ariaLabel ?? element.textContent.trim());
        expect(names()).not.toContain('Remove the target quantity of Clos du Test');

        appPage.data = { ...appPage.data, authenticated: false };
        props.data = { ...props.data, inShortage: true };

        await expect
            .poll(names)
            .toEqual([
                '← Back',
                'Hide stock',
                'View barcode/QR code',
                'View barcode/QR code',
                'Show consumed'
            ]);
    });
});
