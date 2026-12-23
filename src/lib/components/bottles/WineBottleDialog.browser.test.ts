import type { ComponentProps } from 'svelte';
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { show, toast } from '../../../test/browser/render.svelte';
import {
    actionRefusal,
    actionSuccess,
    answerRequests,
    apiRefusal
} from '../../../test/browser/requests';
import { page as appPage } from '../../../test/browser/sveltekit.svelte';
import WineBottleDialog from './WineBottleDialog.svelte';

type Props = ComponentProps<typeof WineBottleDialog>;

const bottle = {
    id: 'b1',
    definitionId: 'clos',
    formatId: 'standard',
    originId: null,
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
    notes: 'By the river',
    barcode: 'TEST001',
    availability: 'available',
    consumedDate: null
} as unknown as NonNullable<Props['editBottle']>;

const dialog = page.getByRole('dialog', { name: /wine bottle$/ });
const button = (name: string) => dialog.getByRole('button', { name, exact: true });
const vintage = dialog.getByRole('textbox', { name: 'Vintage (year)' });
const offer = page.getByRole('dialog').filter({ hasText: 'This wine is on your wishlist' });

/** What the form asks for a new bottle of a wine, each time that it opens. */
const loads = () => [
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
const saved = () => actionSuccess({ bottles: [{ id: 'new', definitionId: 'clos' }] });

const showDialog = (props: Partial<Props> = {}) =>
    show(WineBottleDialog, {
        open: true,
        selectedDefinitionId: undefined,
        editBottle: null,
        duplicateMode: false,
        onSaved: vi.fn(),
        ...props
    });

async function chooseFormat() {
    await dialog.getByRole('combobox', { name: 'Format *' }).click();
    await page.getByRole('option', { name: '75 cl' }).click();
}

beforeEach(() => {
    appPage.data = {
        ...appPage.data,
        wishedWines: { clos: 'wish/1' },
        references: {
            ...appPage.data.references,
            wineFormats: [{ id: 'standard', name: '75 cl' }]
        }
    };
});

describe('WineBottleDialog', () => {
    it('adds bottles one after the other, then offers once to remove the wish', async () => {
        const sent = answerRequests(...loads(), saved(), ...loads(), saved(), Response.json({}));
        const props = await showDialog({ selectedDefinitionId: 'clos' });

        await chooseFormat();
        await vintage.fill('2020');
        await button('Save & add another').click();
        await expect.poll(() => props.onSaved).toHaveBeenLastCalledWith(true);
        await expect.element(vintage).toHaveValue('');
        await expect.element(offer).not.toBeInTheDocument();
        await chooseFormat();
        await button('Save bottle').click();

        await expect.element(dialog).not.toBeInTheDocument();
        expect(props.onSaved).toHaveBeenLastCalledWith(false);
        expect(Object.fromEntries(sent[6].body as URLSearchParams)).toMatchObject({
            definitionId: 'clos',
            formatId: 'standard',
            vintage: '2020',
            next: 'another'
        });
        await offer.getByRole('button', { name: 'Remove from the list' }).click();
        await expect.element(toast('Removed from the wishlist')).toBeVisible();
        await expect.element(offer).not.toBeInTheDocument();
        expect(sent.at(-1)).toMatchObject({ method: 'DELETE', url: '/api/wishes/wish%2F1' });
    });

    // Found with BUG-59: the form stays in the page, with the focus, while its dialog fades out.
    it('adds a bottle once when Enter is pressed again while it closes', async () => {
        appPage.data = { ...appPage.data, wishedWines: {} };
        const sent = answerRequests(...loads(), saved());
        const props = await showDialog({ selectedDefinitionId: 'clos' });
        // The animation that the tests turn off, stopped on its way
        const fading = document.createElement('style');
        fading.textContent =
            '[role="dialog"][data-state="closed"] { animation: 1s paused exit !important; }';
        document.head.append(fading);
        onTestFinished(() => fading.remove());

        await chooseFormat();
        await vintage.fill('2020');
        const typed = vintage.element();
        await userEvent.keyboard('{Enter}');
        await expect.poll(() => props.open).toBe(false);
        expect(document.activeElement).toBe(typed);
        await userEvent.keyboard('{Enter}');
        await new Promise(requestAnimationFrame);

        expect(sent.filter(({ method }) => method === 'POST')).toHaveLength(1);
    });

    it('offers to remove the wish of a bottle added before a cancel, and only once', async () => {
        answerRequests(...loads(), saved(), ...loads(), ...loads());
        const props = await showDialog({ selectedDefinitionId: 'clos' });

        await chooseFormat();
        await button('Save & add another').click();
        await expect.element(button('Save & add another')).toBeEnabled();
        await button('Cancel').click();
        await offer.getByRole('button', { name: 'Keep it on the list' }).click();
        await expect.element(offer).not.toBeInTheDocument();
        props.open = true;
        await expect.element(button('Save bottle')).toBeEnabled();
        await button('Cancel').click();
        await expect.element(dialog).not.toBeInTheDocument();

        expect(offer.elements()).toHaveLength(0);
    });

    it('duplicates a bottle without its code, and stays open when the server refuses', async () => {
        const sent = answerRequests(...loads(), actionRefusal(404, 'not_found'), 'lost', saved());
        const props = await showDialog({ editBottle: bottle, duplicateMode: true });

        await expect.element(dialog).toHaveAccessibleName('Duplicate wine bottle');
        await expect.element(button('Save & add another')).not.toBeInTheDocument();
        await vintage.fill('2016');
        await button('Duplicate bottle').click();
        await expect.element(toast(/This item no longer exists/)).toBeVisible();
        await button('Duplicate bottle').click();
        await expect.element(toast(/Something went wrong/)).toBeVisible();
        await expect.element(vintage).toHaveValue('2016');
        expect(props.onSaved).not.toHaveBeenCalled();
        await button('Duplicate bottle').click();

        await expect.element(dialog).not.toBeInTheDocument();
        expect(props.onSaved).toHaveBeenCalledExactlyOnceWith(false);
        expect(sent.at(-1)?.url).toBe('/wines?/createBottles');
        const fields = Object.fromEntries(sent.at(-1)?.body as URLSearchParams);
        expect(fields).toMatchObject({
            definitionId: 'clos',
            vintage: '2016',
            notes: 'By the river'
        });
        expect(fields).not.toHaveProperty('id');
        expect(fields.barcode).toBe('');
        await expect.element(offer).toBeVisible();
    });

    it('offers nothing after an edit', async () => {
        const [cases, containers, occupancy, , names] = loads();
        const sent = answerRequests(cases, containers, occupancy, names, saved());
        const props = await showDialog({ editBottle: bottle });

        await expect.element(dialog).toHaveAccessibleName('Edit wine bottle');
        await vintage.fill('2016');
        await button('Update bottle').click();

        await expect.element(dialog).not.toBeInTheDocument();
        expect(props.onSaved).toHaveBeenCalledExactlyOnceWith(false);
        expect(sent.at(-1)?.url).toBe('/wines?/updateBottle');
        await expect.element(offer).not.toBeInTheDocument();
    });

    it('only says that a bottle is saved when its answer comes once closed', async () => {
        const late = Promise.withResolvers<Response>();
        answerRequests(...loads(), late.promise);
        const props = await showDialog({ selectedDefinitionId: 'clos' });

        await chooseFormat();
        await button('Save & add another').click();
        await button('Cancel').click();
        await expect.element(dialog).not.toBeInTheDocument();
        late.resolve(saved());

        await expect.element(toast('Save bottle: saved')).toBeVisible();
        // A question would come over whatever the user does by now
        expect(offer.elements()).toHaveLength(0);
        // The dialog does not stay open for another bottle
        expect(props.onSaved).toHaveBeenCalledExactlyOnceWith(false);
    });

    it('leaves the form of a new bottle alone when an edit is saved late', async () => {
        const [cases, containers, occupancy, , names] = loads();
        const late = Promise.withResolvers<Response>();
        answerRequests(cases, containers, occupancy, names, late.promise, ...loads());
        const props = await showDialog({ editBottle: bottle, selectedDefinitionId: 'clos' });

        await button('Update bottle').click();
        await button('Cancel').click();
        await expect.element(dialog).not.toBeInTheDocument();
        props.editBottle = null;
        props.open = true;
        await vintage.fill('2020');
        late.resolve(saved());

        await expect.element(toast('Update bottle: saved')).toBeVisible();
        expect(props.open).toBe(true);
        await expect.element(vintage).toHaveValue('2020');
        await button('Cancel').click();
        await expect.element(dialog).not.toBeInTheDocument();
        expect(offer.elements()).toHaveLength(0);
    });
});
