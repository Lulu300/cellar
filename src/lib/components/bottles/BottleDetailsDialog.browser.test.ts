import type { ComponentProps } from 'svelte';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { registerLoginDialog } from '#lib/components/layout/login-prompt.js';
import { show, toast } from '../../../test/browser/render.svelte';
import { actionSuccess, answerRequests, apiRefusal } from '../../../test/browser/requests';
import { navigation, page as appPage } from '../../../test/browser/sveltekit.svelte';
import BottleDetailsDialog from './BottleDetailsDialog.svelte';

type Props = ComponentProps<typeof BottleDetailsDialog>;
type Bottle = NonNullable<Props['bottles']>[number];

const bottle = (id: string, fields: Partial<Bottle> = {}): Bottle => ({
    id,
    definitionId: 'clos',
    vintage: 2015,
    optimum: null,
    drinkFrom: null,
    drinkBefore: null,
    originId: null,
    origin: null,
    formatId: 'standard',
    format: '75 cl',
    barcode: `CODE-${id}`,
    purchasePrice: null,
    purchaseDate: null,
    currentValue: null,
    currentValueDate: null,
    storageCaseId: null,
    storageCase: null,
    notes: null,
    availability: 'available',
    consumedDate: null,
    createdAt: new Date(0),
    updatedAt: new Date(0),
    ...fields
});

const bottles = [
    bottle('old', { purchaseDate: new Date(2020, 0, 5), vintage: 2010 }),
    bottle('new', { purchaseDate: new Date(2024, 0, 5), vintage: 2020 }),
    bottle('middle', { purchaseDate: new Date(2022, 0, 5), vintage: 2005 })
];

const details = page.getByRole('dialog', { name: 'Clos du Test – Domaine du Test' });
const row = (id: string) => details.getByRole('row').filter({ hasText: `CODE-${id}` });
const tick = (id: string) => row(id).getByRole('checkbox');
const selectAll = details.getByRole('checkbox', { name: 'Select all' });
const count = details.getByRole('status');
const action = (name: string) => details.getByRole('button', { name });

function showDialog(props: Partial<Props> = {}) {
    return show(BottleDetailsDialog, {
        open: true,
        wineDefinition: { id: 'clos/1', name: 'Clos du Test', producer: 'Domaine du Test' },
        bottles,
        failed: false,
        scan: null,
        partialBarcode: false,
        unpricedOnly: false,
        onBottlesChanged: vi.fn(),
        onClose: vi.fn(),
        ...props
    });
}

/** The codes of the bottles, in the order of the table. */
const codes = () =>
    details
        .getByRole('row')
        .elements()
        .flatMap((element) => element.textContent.match(/CODE-(\w+)/)?.[1] ?? []);

describe('BottleDetailsDialog', () => {
    it('changes the bottles ticked, then clears the selection and reloads them', async () => {
        const { onBottlesChanged } = await showDialog();
        const sent = answerRequests(Response.json({ bottles: [] }));

        await tick('new').click();
        await tick('old').click();
        await tick('middle').click();
        await tick('middle').click();
        await expect.element(count).toMatchTextContent('2 bottles selected');
        await action('Change bottle availability').click();
        const status = page.getByRole('dialog', { name: 'Change the status of 2 bottles' });
        await status.getByRole('button', { name: 'Confirm' }).click();

        await expect.element(toast('2 bottles updated')).toBeVisible();
        await expect.element(status).not.toBeInTheDocument();
        await expect.element(count).toMatchTextContent('0 bottles selected');
        expect(onBottlesChanged).toHaveBeenCalledOnce();
        expect(sent[0].body).toMatchObject({ ids: ['new', 'old'] });
    });

    it('keeps the selection when the server refuses the change', async () => {
        const { onBottlesChanged } = await showDialog();
        answerRequests('lost');

        await selectAll.click();
        await action('Drinking window').click();
        const dating = page.getByRole('dialog', { name: 'Drinking window' });
        await dating.getByRole('button', { name: /^This year/ }).click();
        await expect.element(toast(/server could not be reached/)).toBeVisible();
        await dating.getByRole('button', { name: 'Cancel' }).click();

        await expect.element(count).toMatchTextContent('3 bottles selected');
        expect(onBottlesChanged).not.toHaveBeenCalled();
    });

    // BUG-53 (#78)
    it.fails('no longer counts a ticked bottle that left the list', async () => {
        const props = await showDialog();
        await tick('new').click();
        await tick('old').click();

        props.bottles = bottles.filter(({ id }) => id !== 'old');
        await expect.element(row('old')).not.toBeInTheDocument();

        expect(count.element().textContent).toContain('1 bottle selected');
    });

    it('edits one bottle, then clears the selection and reloads them', async () => {
        const { onBottlesChanged } = await showDialog();
        const sent = answerRequests(
            Response.json([]),
            Response.json([]),
            Response.json({}),
            Response.json([]),
            actionSuccess({ bottles: [] })
        );

        await tick('new').click();
        await row('old').getByRole('button', { name: 'Edit' }).click();
        const edit = page.getByRole('dialog', { name: 'Edit wine bottle' });
        await expect
            .element(edit.getByRole('textbox', { name: 'Vintage (year)' }))
            .toHaveValue('2010');
        await edit.getByRole('textbox', { name: 'Vintage (year)' }).fill('2011');
        await edit.getByRole('button', { name: 'Update bottle' }).click();

        await expect.element(edit).not.toBeInTheDocument();
        expect(onBottlesChanged).toHaveBeenCalledOnce();
        await expect.element(count).toMatchTextContent('0 bottles selected');
        expect(Object.fromEntries(sent.at(-1)?.body as URLSearchParams)).toEqual({
            id: 'old',
            vintage: '2011'
        });
    });

    it('drops the bottles deleted elsewhere, and keeps the others ready to move', async () => {
        const { onBottlesChanged } = await showDialog();
        const sent = answerRequests(
            Response.json([]),
            Response.json([]),
            Response.json({}),
            apiRefusal(404, 'not_found', { ids: ['old', 'middle'] }),
            Response.json({ bottles: [] })
        );

        await selectAll.click();
        await action('Move to…').click();
        const move = page.getByRole('dialog', { name: /^Change location/ });
        await move.getByRole('button', { name: 'Confirm' }).click();
        await expect.element(toast(/2 of these bottles no longer exist/)).toBeVisible();
        await expect.element(move).toHaveAccessibleName('Change location');
        expect(onBottlesChanged).toHaveBeenCalledOnce();
        await move.getByRole('button', { name: 'Confirm' }).click();

        await expect.element(toast('1 bottle moved')).toBeVisible();
        expect(sent.at(-1)?.body).toMatchObject({ ids: ['new'] });
    });

    it('sorts the bottles by their header, the last bought first', async () => {
        await showDialog();

        await expect.element(row('new')).toBeVisible();
        expect(codes()).toEqual(['new', 'middle', 'old']);
        await details.getByRole('button', { name: 'Purchase date' }).click();
        await expect.poll(codes).toEqual(['old', 'middle', 'new']);
        await details.getByRole('button', { name: 'Vintage' }).click();

        await expect.poll(codes).toEqual(['middle', 'old', 'new']);
        await expect
            .element(details.getByRole('cell', { name: 'Vintage' }))
            .toHaveAttribute('aria-sort', 'ascending');
    });

    it('ticks the bottle scanned, once, and says where it is', async () => {
        const stored = bottle('scanned', {
            storageCase: { name: 'Rack1', container: { name: 'Rack' } }
        } as Partial<Bottle>);
        const props = await showDialog({
            bottles: null,
            scan: { barcode: 'CODE-scanned' },
            partialBarcode: true
        });
        await expect.element(details.getByRole('status')).toHaveTextContent('Loading bottles…');
        props.bottles = [...bottles, stored];

        await expect.element(tick('scanned')).toBeChecked();
        const found = details.getByRole('paragraph').filter({ hasText: 'Partial match' });
        await expect.element(found).toMatchTextContent(/2015 · .*Rack1 · CODE-scanned/);
        await action('Clear selection').click();
        await expect.element(selectAll).toHaveFocus();
        props.bottles = [...props.bottles];

        await expect.element(tick('scanned')).not.toBeChecked();
        await expect.element(found).not.toBeInTheDocument();
    });

    it('forgets the selection once closed', async () => {
        const props = await showDialog();

        await tick('new').click();
        await userEvent.keyboard('{Escape}');
        await expect.element(details).not.toBeInTheDocument();
        expect(props.onClose).toHaveBeenCalledOnce();
        props.open = true;

        await expect.element(tick('new')).not.toBeChecked();
    });

    it('leads to the page of the wine from its name', async () => {
        const props = await showDialog();

        await details.getByRole('button', { name: 'Clos du Test – Domaine du Test' }).click();

        await expect.element(details).not.toBeInTheDocument();
        expect(props.open).toBe(false);
        expect(props.onClose).toHaveBeenCalledOnce();
        expect(navigation.goto).toHaveBeenCalledExactlyOnceWith('/wines/clos%2F1');
    });

    it('asks a visitor to log in rather than change a bottle, and keeps the selection', async () => {
        const askToLogIn = vi.fn();
        onTestFinished(registerLoginDialog(askToLogIn));
        appPage.data = { ...appPage.data, authenticated: false };
        await showDialog();

        await row('new').getByRole('button', { name: 'Edit' }).click();
        await tick('new').click();
        await action('Change bottle availability').click();

        expect(askToLogIn).toHaveBeenCalledTimes(2);
        await expect.element(tick('new')).toBeChecked();
        expect(page.getByRole('dialog').elements()).toHaveLength(1);
    });

    it('says that the bottles could not be loaded, or that none is left', async () => {
        const props = await showDialog({ bottles: null, failed: true });
        await expect
            .element(details.getByRole('alert'))
            .toHaveTextContent('The bottles could not be loaded. Please try again.');

        props.failed = false;
        props.bottles = [bottle('drunk', { availability: 'consumed' })];
        await expect
            .element(details.getByRole('cell', { name: 'No bottles of this wine in stock.' }))
            .toBeVisible();
        props.unpricedOnly = true;

        await expect
            .element(details.getByRole('cell', { name: 'No bottles found with current filters' }))
            .toBeVisible();
    });
});
