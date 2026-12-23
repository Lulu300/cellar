import { describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { CELLAR } from '#lib/shared/dependencies.js';
import { show, toast } from '../../../test/browser/render.svelte';
import { actionSuccess, answerRequests, apiRefusal } from '../../../test/browser/requests';
import { navigation } from '../../../test/browser/sveltekit.svelte';
import CaseBottlesDialog from './CaseBottlesDialog.svelte';

const dialog = page.getByRole('dialog', { name: 'A1 · Rack', exact: true });
const moving = page.getByRole('dialog', { name: /^Change location/ });
const dating = page.getByRole('dialog', { name: 'Drinking window' });
const editor = page.getByRole('dialog', { name: 'Edit wine bottle' });
const button = (name: string) => dialog.getByRole('button', { name });
const selection = dialog.getByRole('status');
const FAILED = 'The bottles could not be loaded. Please try again.';

const bottle = (name: string) => ({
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
    barcode: null,
    availability: 'available',
    consumedDate: null,
    storageCaseId: 'a1',
    storageCase: { id: 'a1', name: 'A1' },
    definition: { id: name, name, producer: null, color: 'Red', colorHex: '#7b1e2b' }
});
const [clos, graves, mas] = ['Clos', 'Graves', 'Mas'].map(bottle);

async function showCase(answer: Response | 'lost' = Response.json([mas, clos, graves])) {
    const sent = answerRequests(answer);
    const onClose = vi.fn();
    await show(CaseBottlesDialog, {
        storageCase: { id: 'a1', name: 'A1', capacity: 6, bottles: 3 },
        caseNames: new Map([['a1', 'A1 · Rack']]),
        onClose
    });
    return { sent, onClose };
}

/** The wines of the rows, in their order. */
const wines = () =>
    dialog
        .getByRole('link')
        .elements()
        .map((link) => link.textContent.trim());
const expectWines = (...names: string[]) => expect.poll(wines).toEqual(names);

const tick = (name: string) =>
    dialog.getByRole('row').filter({ hasText: name }).getByRole('checkbox').click();

/** What the forms load: the cases, their containers and bottles. */
const cases = () => [
    Response.json([
        { id: 'a1', name: 'A1', capacity: 6, containerId: 'a' },
        { id: 'b1', name: 'B1', capacity: 6, containerId: 'a' }
    ]),
    Response.json([{ id: 'a', name: 'A' }]),
    Response.json({ a1: 3 })
];

describe('CaseBottlesDialog', () => {
    it('shows the bottles of the case by wine, and closes on Escape', async () => {
        const { sent, onClose } = await showCase();

        await expectWines('Clos', 'Graves', 'Mas');
        await expect.element(dialog).toHaveAccessibleDescription('3 of 6 places used');
        expect(sent).toMatchObject([{ method: 'GET', url: '/api/storage-cases/a1/bottles' }]);
        await button('Wine').click();
        await expectWines('Mas', 'Graves', 'Clos');
        await userEvent.keyboard('{Escape}');

        expect(onClose).toHaveBeenCalledOnce();
    });

    it.each([
        ['refuses', () => apiRefusal(500, 'internal_error')],
        ['cannot be reached', () => 'lost' as const]
    ])('says that the bottles could not be loaded when the server %s', async (_, answer) => {
        await showCase(answer());

        await expect.element(dialog.getByText(FAILED)).toBeVisible();
        await expect.element(dialog.getByRole('table')).not.toBeInTheDocument();
    });

    it('moves the bottles ticked, then loads the case and the cellar again', async () => {
        const { sent } = await showCase();
        await tick('Clos');
        await tick('Mas');
        await expect.element(selection).toHaveTextContent('2 bottles selected');
        // The count is of the whole case
        await expect.element(button('Count this case')).not.toBeInTheDocument();
        answerRequests(...cases());

        await button('Move to…').click();
        await moving.getByRole('combobox', { name: 'Storage case' }).click();
        await page.getByRole('option', { name: /^B1/ }).click();
        answerRequests('lost');
        const confirm = moving.getByRole('button', { name: 'Confirm' });
        await confirm.click();
        await expect.element(toast(/server could not be reached/)).toBeVisible();
        await expect.element(selection).toHaveTextContent('2 bottles selected');
        expect(navigation.invalidate).not.toHaveBeenCalled();
        answerRequests(Response.json([clos, mas]), Response.json([graves]));
        await confirm.click();

        await expect.element(toast('2 bottles moved')).toBeVisible();
        await expect.element(moving).not.toBeInTheDocument();
        await expectWines('Graves');
        await expect.element(selection).toHaveTextContent('0 bottles selected');
        await expect.element(button('Count this case')).toBeVisible();
        expect(navigation.invalidate).toHaveBeenCalledExactlyOnceWith(CELLAR);
        const body = { ids: ['Mas', 'Clos'], changes: { storageCaseId: 'b1' } };
        const change = { method: 'PATCH', url: '/api/bottles', body };
        expect(sent.filter(({ method }) => method === 'PATCH')).toEqual([change, change]);
    });

    it('leaves a bottle deleted elsewhere out of the selection, to date the others', async () => {
        const { sent } = await showCase();
        await dialog.getByRole('checkbox', { name: 'Select all' }).click();
        await expect.element(selection).toHaveTextContent('3 bottles selected');
        answerRequests(
            apiRefusal(404, 'not_found', { ids: ['Mas'] }),
            Response.json([clos, graves])
        );

        await button('Drinking window').click();
        await dating.getByRole('button', { name: /^This year/ }).click();
        await expect
            .element(toast(/1 of these bottles no longer exists. The list is up to date/))
            .toBeVisible();
        await expectWines('Clos', 'Graves');
        await expect.element(selection).toHaveTextContent('2 bottles selected');
        answerRequests(Response.json([]), Response.json([clos, graves]));
        await dating.getByRole('button', { name: /^This year/ }).click();

        await expect.element(toast('2 bottles updated')).toBeVisible();
        await expect.element(dating).not.toBeInTheDocument();
        const thisYear = String(new Date().getFullYear());
        expect(sent.at(-2)).toMatchObject({
            method: 'PATCH',
            body: { ids: ['Clos', 'Graves'], changes: { drinkFrom: null, drinkBefore: thisYear } }
        });
    });

    it('no longer counts a ticked bottle that left the case', async () => {
        await showCase();
        await dialog.getByRole('checkbox', { name: 'Select all' }).click();
        // Mas was deleted elsewhere, and Graves moved.
        answerRequests(apiRefusal(404, 'not_found', { ids: ['Mas'] }), Response.json([clos]));

        await button('Drinking window').click();
        await dating.getByRole('button', { name: /^This year/ }).click();
        await expectWines('Clos');
        await dating.getByRole('button', { name: 'Cancel' }).click();

        await expect.element(selection).toHaveTextContent('1 bottle selected');
        await button('Drinking window').click();
        await expect.element(dating).toHaveAccessibleDescription('1 bottle · No date');
    });

    it('says that the bottles changed could not be loaded again', async () => {
        await showCase();
        await tick('Clos');
        answerRequests(Response.json([]), 'lost');

        await button('Drinking window').click();
        await dating.getByRole('button', { name: /^This year/ }).click();

        await expect.element(toast('1 bottle updated')).toBeVisible();
        await expect.element(dialog.getByText(FAILED)).toBeVisible();
        await expect.element(dating).not.toBeInTheDocument();
        await expect.element(dialog.getByRole('table')).not.toBeInTheDocument();
        expect(navigation.invalidate).toHaveBeenCalledExactlyOnceWith(CELLAR);
    });

    it('edits a bottle from its menu, then loads the case and the cellar again', async () => {
        await showCase();
        await button('Actions for Clos 2018').click();
        const names = [
            { id: 'Clos', name: 'Clos', producer: null, color: 'Red', appellationName: 'Margaux' }
        ];
        answerRequests(...cases(), Response.json(names));

        await page.getByRole('menuitem', { name: 'Edit wine bottle' }).click();
        await expect.element(editor.getByRole('combobox', { name: 'Wine *' })).toHaveValue('Clos');
        await editor.getByRole('textbox', { name: 'Vintage (year)' }).fill('2020');
        answerRequests(
            actionSuccess({ bottles: [{ id: 'Clos', definitionId: 'Clos' }] }),
            Response.json([{ ...clos, vintage: 2020 }])
        );
        await editor.getByRole('button', { name: 'Update bottle' }).click();

        await expect.element(editor).not.toBeInTheDocument();
        await expect.element(button('Actions for Clos 2020')).toBeVisible();
        expect(navigation.invalidate).toHaveBeenCalledExactlyOnceWith(CELLAR);
    });

    it('comes back from the count of the case', async () => {
        await showCase();
        const count = page.getByRole('dialog', { name: 'Inventory · A1 · Rack' });
        answerRequests(Response.json({ bottles: [clos], wines: [], cases: [], labels: [] }));

        await button('Count this case').click();
        await expect.element(count.getByText('Expected bottles found · 0/1')).toBeVisible();
        await userEvent.keyboard('{Escape}');

        await expect.element(count).not.toBeInTheDocument();
        await expectWines('Clos', 'Graves', 'Mas');
    });
});
