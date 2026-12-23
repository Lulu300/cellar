import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { registerLoginDialog } from '#lib/components/layout/login-prompt.js';
import { CELLAR } from '#lib/shared/dependencies.js';
import { show, toast } from '../../../test/browser/render.svelte';
import {
    actionRefusal,
    actionSuccess,
    answerRequests,
    apiRefusal
} from '../../../test/browser/requests';
import { navigation, page as appPage } from '../../../test/browser/sveltekit.svelte';
import AllBottlesDialog from './AllBottlesDialog.svelte';

const dialog = page.getByRole('dialog', { name: 'All bottles' });
const editor = page.getByRole('dialog', { name: 'Edit wine bottle' });
const update = editor.getByRole('button', { name: 'Update bottle' });
const vintage = editor.getByRole('textbox', { name: 'Vintage (year)' });
const search = dialog.getByRole('textbox', { name: 'Search by wine name' });
const barcodeFilter = dialog.getByRole('combobox', { name: 'Barcode filter:' });
const caseFilter = dialog.getByRole('combobox', { name: 'Filter by case:' });
const FAILED = 'The bottles could not be loaded. Please try again.';

/** A bottle of the wine `name`, in the case `place` when given. */
const bottle = (name: string, place?: string, barcode: string | null = null) => ({
    id: name,
    definitionId: name,
    formatId: 'standard',
    format: '75 cl',
    originId: null,
    origin: null,
    vintage: 2018,
    optimum: null,
    drinkFrom: null,
    drinkBefore: null,
    purchasePrice: null,
    purchaseDate: null,
    currentValue: null,
    currentValueDate: null,
    notes: null,
    barcode,
    availability: 'available',
    consumedDate: null,
    storageCaseId: place ?? null,
    storageCase: place ? { id: place, name: place.toUpperCase() } : null,
    definition: {
        id: name,
        name,
        producer: null,
        appellation: 'Margaux',
        color: 'Red',
        colorHex: '#7b1e2b'
    }
});
const cellar = [
    bottle('Château', 'a1', 'WINE000001'),
    bottle('Clos', 'b1'),
    bottle('Mas', undefined, 'WINE000002')
];
const caseNames = new Map([['a1', 'A1 · Rack']]);

const showDialog = (...answers: Parameters<typeof answerRequests>) => {
    const sent = answerRequests(...answers);
    return show(AllBottlesDialog, { open: true, caseNames }).then((props) => ({ props, sent }));
};

/** The wines of the rows, in their order. */
const wines = () =>
    dialog
        .getByRole('link')
        .elements()
        .map((link) => link.textContent.trim());
const expectWines = (...names: string[]) => expect.poll(wines).toEqual(names);

const editButton = (name: string) =>
    dialog.getByRole('row').filter({ hasText: name }).getByRole('button', { name: 'Edit' });
async function choose(filter: typeof caseFilter, name: string) {
    await filter.click();
    await page.getByRole('option', { name }).click();
}

/** What the bottle form loads: the cases, their containers and bottles, then the wines. */
const formLoads = () => [
    Response.json([]),
    Response.json([]),
    Response.json({}),
    Response.json(
        cellar.map(({ definition: { id, name } }) => ({
            ...{ id, name, producer: null, color: 'Red' },
            appellationName: 'Margaux'
        }))
    )
];

async function openEditor(name: string) {
    const loads = formLoads();
    const before = answerRequests(...loads).length;
    await editButton(name).click();
    await expect.element(editor.getByRole('combobox', { name: 'Wine *' })).toHaveValue(name);
    return before + loads.length;
}

/** Time for a dialog to leave the page, or for the rows to change. */
async function frames() {
    for (let i = 0; i < 2; i++) await new Promise(requestAnimationFrame);
}

describe('the list of AllBottlesDialog', () => {
    it('finds the bottles by name or appellation, barcode and case', async () => {
        await showDialog(Response.json(cellar));
        await expect.element(dialog.getByText('Showing 3 bottles not consumed')).toBeVisible();

        await search.fill('chateau');
        await expectWines('Château');
        await search.fill('margaux');
        await expect.poll(wines).toHaveLength(3);
        await choose(barcodeFilter, 'Without barcode');
        await expectWines('Clos');
        await choose(barcodeFilter, 'With barcode');
        await expect.poll(() => wines().sort()).toEqual(['Château', 'Mas']);
        await choose(caseFilter, 'No storage case');
        await expectWines('Mas');
        // Named as on the storage page, which tells two cases of the same name apart
        await choose(caseFilter, 'A1 · Rack');
        await expect.element(caseFilter).toHaveTextContent('A1 · Rack');
        await expectWines('Château');
        await choose(barcodeFilter, 'Without barcode');

        await expect
            .element(dialog.getByText('No bottles found with current filters'))
            .toBeVisible();
    });

    it('sorts the bottles by the column clicked, then the other way', async () => {
        await showDialog(Response.json(cellar));
        const wine = dialog.getByRole('button', { name: 'Wine', exact: true });
        const direction = () => wine.element().closest('th')!.ariaSort;

        await wine.click();
        await expectWines('Château', 'Clos', 'Mas');
        expect(direction()).toBe('ascending');
        await wine.click();

        await expectWines('Mas', 'Clos', 'Château');
        expect(direction()).toBe('descending');
    });

    it('shows 50 bottles at a time, and what a filter finds from its first page', async () => {
        const many = Array.from({ length: 60 }, (_, index) => bottle(`Wine ${index + 1}`));
        await showDialog(Response.json(many));

        await expect.element(dialog.getByText('Showing 1 to 50 of 60')).toBeVisible();
        await dialog.getByRole('button', { name: 'Next' }).click();
        await expect.poll(wines).toHaveLength(10);
        await search.fill('wine');
        await expect.poll(wines).toHaveLength(50);
        for (const [filter, name] of [
            [barcodeFilter, 'Without barcode'],
            [caseFilter, 'No storage case']
        ] as const) {
            await dialog.getByRole('button', { name: 'Next' }).click();
            await expect.poll(wines).toHaveLength(10);
            await choose(filter, name);
            await expect.poll(wines).toHaveLength(50);
        }
        await search.fill('wine 6');

        await expectWines('Wine 6', 'Wine 60');
        await expect.element(dialog.getByRole('navigation')).not.toBeInTheDocument();
    });

    it('says that the bottles could not be loaded, and loads them once opened again', async () => {
        const { props, sent } = await showDialog(apiRefusal(500, 'internal_error'));
        await expect.element(dialog.getByText(FAILED)).toBeVisible();

        for (const answer of ['lost', Response.json(cellar)] as const) {
            await userEvent.keyboard('{Escape}');
            await expect.element(dialog).not.toBeInTheDocument();
            answerRequests(answer);
            props.open = true;
            await expect.element(dialog).toBeVisible();
            if (answer === 'lost') await expect.element(dialog.getByText(FAILED)).toBeVisible();
        }

        await expect.poll(wines).toHaveLength(3);
        expect(sent.map(({ url }) => url)).toEqual(Array(3).fill('/api/bottles/non-consumed'));
    });

    // BUG-48: the answer of the first opening, when it came last, replaced the bottles.
    it.each([
        ['fails', () => apiRefusal(500, 'internal_error')],
        ['answers', () => Response.json([])]
    ])('keeps the bottles loaded when an earlier load %s late', async (_, answer) => {
        const first = Promise.withResolvers<Response>();
        const { props } = await showDialog(first.promise, Response.json(cellar));

        await userEvent.keyboard('{Escape}');
        await expect.element(dialog).not.toBeInTheDocument();
        props.open = true;
        await expect.poll(wines).toHaveLength(3);
        const late = answer();
        const read = late.clone();
        first.resolve(late);
        await read.text();
        await frames();

        expect(wines()).toHaveLength(3);
        await expect.element(dialog.getByText(FAILED)).not.toBeInTheDocument();
    });

    it('goes on loading when an earlier load ends first', async () => {
        const [first, last] = [
            Promise.withResolvers<Response>(),
            Promise.withResolvers<Response>()
        ];
        const { props } = await showDialog(first.promise, last.promise);

        await userEvent.keyboard('{Escape}');
        await expect.element(dialog).not.toBeInTheDocument();
        props.open = true;
        await expect.element(dialog).toBeVisible();
        first.resolve(apiRefusal(500, 'internal_error'));
        await frames();
        await expect.element(dialog.getByText('Loading bottles…')).toBeVisible();
        await expect.element(dialog.getByText(FAILED)).not.toBeInTheDocument();
        last.resolve(Response.json(cellar));

        await expect.poll(wines).toHaveLength(3);
    });
});

describe('a bottle edited from AllBottlesDialog', () => {
    it('is loaded again with the cellar, without the filter of the case that it left', async () => {
        const { sent } = await showDialog(Response.json(cellar));
        await choose(caseFilter, 'B1');
        await expectWines('Clos');
        const opened = await openEditor('Clos');
        answerRequests(
            actionSuccess({ bottles: [{ id: 'Clos', definitionId: 'Clos' }] }),
            Response.json([cellar[0], { ...cellar[1], storageCase: null }])
        );

        await vintage.fill('2020');
        await update.click();

        await expect.element(editor).not.toBeInTheDocument();
        await expect.element(caseFilter).toHaveTextContent('All cases');
        await expect.poll(wines).toHaveLength(2);
        expect(navigation.invalidate).toHaveBeenCalledExactlyOnceWith(CELLAR);
        expect(sent.slice(opened)).toMatchObject([
            { method: 'POST', url: '/wines?/updateBottle' },
            { method: 'GET', url: '/api/bottles/non-consumed' }
        ]);
        expect(Object.fromEntries(sent[opened].body as URLSearchParams)).toEqual({
            id: 'Clos',
            vintage: '2020'
        });
    });

    it('is saved even when the list cannot be loaded again', async () => {
        await showDialog(Response.json(cellar));
        await openEditor('Clos');
        answerRequests(actionSuccess({ bottles: [{ id: 'Clos', definitionId: 'Clos' }] }), 'lost');

        await vintage.fill('2020');
        await update.click();

        await expect.element(dialog.getByText(FAILED)).toBeVisible();
        await expect.element(editor).not.toBeInTheDocument();
        await expect.element(dialog.getByRole('table')).not.toBeInTheDocument();
        expect(navigation.invalidate).toHaveBeenCalledExactlyOnceWith(CELLAR);
    });

    it('stays in its form when the server refuses the change', async () => {
        await showDialog(Response.json(cellar));
        await openEditor('Clos');
        answerRequests(actionRefusal(409, 'duplicate_barcode'));

        await vintage.fill('2020');
        await update.click();

        await expect.element(toast(/This barcode is already assigned/)).toBeVisible();
        await expect.element(vintage).toHaveValue('2020');
        await expect.element(update).toBeEnabled();
        expect(navigation.invalidate).not.toHaveBeenCalled();
    });

    it('asks a visitor to log in rather than open the form', async () => {
        appPage.data = { ...appPage.data, authenticated: false };
        const showLogin = vi.fn();
        onTestFinished(registerLoginDialog(showLogin));
        await showDialog(Response.json(cellar));

        await editButton('Clos').click();

        await expect.poll(() => showLogin).toHaveBeenCalledOnce();
        await expect.element(editor).not.toBeInTheDocument();
    });

    it('leaves the form of the next bottle open when its answer comes late', async () => {
        await showDialog(Response.json(cellar));
        await openEditor('Clos');
        const late = Promise.withResolvers<Response>();
        answerRequests(late.promise);

        await vintage.fill('2020');
        await update.click();
        await editor.getByRole('button', { name: 'Cancel' }).click();
        await expect.element(editor).not.toBeInTheDocument();
        await openEditor('Mas');
        answerRequests(Response.json(cellar));
        late.resolve(actionSuccess({ bottles: [{ id: 'Clos', definitionId: 'Clos' }] }));
        await expect.poll(() => navigation.invalidate).toHaveBeenCalledOnce();
        await expect.element(toast('Update bottle: saved')).toBeVisible();
        await frames();

        await expect.element(editor).toHaveAttribute('data-state', 'open');
    });
});
