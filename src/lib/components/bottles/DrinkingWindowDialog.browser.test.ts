import type { ComponentProps } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { show, toast } from '../../../test/browser/render.svelte';
import { answerRequests, apiRefusal } from '../../../test/browser/requests';
import DrinkingWindowDialog from './DrinkingWindowDialog.svelte';

const dialog = page.getByRole('dialog', { name: 'Drinking window' });
const button = (name: string | RegExp) => dialog.getByRole('button', { name });
const thisMonth = button('This month before the end of Nov 2026');
const choose = button('Choose…');
const from = dialog.getByRole('group', { name: 'From' });
const before = dialog.getByRole('group', { name: 'Before the end of' });
const year = (end: typeof from) => end.getByRole('combobox', { name: 'Year' });
const month = (end: typeof from) => end.getByRole('combobox', { name: 'Month' });

type Bottle = ComponentProps<typeof DrinkingWindowDialog>['bottles'][number];

const undated: Bottle = { id: 'undated', drinkFrom: null, drinkBefore: null, optimum: null };
const dated: Bottle = { ...undated, id: 'dated', drinkFrom: '2025', drinkBefore: '2030-06' };

function showDialog(bottles: Bottle[]) {
    return show(DrinkingWindowDialog, {
        bottles,
        onClose: vi.fn(),
        onSaved: vi.fn(),
        onMissing: vi.fn()
    });
}

const updated = () => Response.json({ bottles: [] });

async function pick(select: ReturnType<typeof year>, option: string) {
    await select.click();
    await page.getByRole('option', { name: option, exact: true }).click();
}

beforeEach(() => vi.setSystemTime(new Date(2026, 10, 15)));
afterEach(() => vi.useRealTimers());

describe('DrinkingWindowDialog', () => {
    it.for([
        ['this month', thisMonth, '2026-11'],
        ['this year', button('This year before the end of 2026'), '2026']
    ] as const)('sets the end to %s in one click, and removes the start', async ([, tile, end]) => {
        const { onClose, onSaved } = await showDialog([dated, undated]);
        const sent = answerRequests(updated());

        await tile.click();

        await expect.element(toast('2 bottles updated')).toBeVisible();
        await expect.poll(() => onClose).toHaveBeenCalledOnce();
        expect(onSaved).toHaveBeenCalledOnce();
        expect(sent).toEqual([
            {
                method: 'PATCH',
                url: '/api/bottles',
                body: {
                    ids: ['dated', 'undated'],
                    changes: { drinkFrom: null, drinkBefore: end }
                }
            }
        ]);
    });

    it('starts from the window that the bottles share, and sends the one chosen', async () => {
        const { onClose } = await showDialog([dated, { ...dated, id: 'other' }]);
        const sent = answerRequests(updated());

        await expect.element(dialog).toHaveAccessibleDescription(/^2 bottles · .*2025.*Jun 2030/);
        await choose.click();
        await expect.element(year(from)).toHaveTextContent('2025');
        await expect.element(month(from)).toHaveTextContent('Start of the year');
        await expect.element(year(before)).toHaveTextContent('2030');
        await expect.element(month(before)).toHaveTextContent('June');
        await pick(month(from), 'September');
        await pick(year(before), '2032');
        await pick(month(before), 'Whole year');
        await button('Confirm').click();

        await expect.poll(() => onClose).toHaveBeenCalledOnce();
        expect(sent[0].body).toEqual({
            ids: ['dated', 'other'],
            changes: { drinkFrom: '2025-09', drinkBefore: '2032' }
        });
    });

    it('starts empty for bottles of several windows, and sends an end left out as none', async () => {
        await showDialog([dated, undated]);
        const sent = answerRequests(updated());

        await choose.click();
        for (const end of [from, before]) {
            await expect.element(year(end)).toHaveTextContent('No date');
            await expect.element(month(end)).toBeDisabled();
        }
        await pick(year(from), '2028');
        await button('Confirm').click();

        await expect
            .poll(() => sent[0]?.body)
            .toMatchObject({ changes: { drinkFrom: '2028', drinkBefore: null } });
    });

    it('keeps the dates chosen when the server refuses them or cannot be reached', async () => {
        const { onClose, onSaved } = await showDialog([undated]);
        const pending = Promise.withResolvers<Response>();
        answerRequests(pending.promise, 'lost', updated());

        await choose.click();
        await pick(year(from), '2030');
        await pick(year(before), '2028');
        await button('Confirm').click();
        for (const control of [thisMonth, choose, year(from), button('Cancel')]) {
            await expect.element(control).toBeDisabled();
        }
        await userEvent.keyboard('{Escape}');
        pending.resolve(apiRefusal(422, 'window_ends_before_start'));
        await expect.element(toast(/drinking window ends before it starts/)).toBeVisible();
        await button('Confirm').click();
        await expect.element(toast(/server could not be reached/)).toBeVisible();
        await expect.element(year(from)).toHaveTextContent('2030');
        await expect.element(year(before)).toHaveTextContent('2028');
        await expect.element(thisMonth).toBeEnabled();
        expect(onSaved).not.toHaveBeenCalled();
        expect(onClose).not.toHaveBeenCalled();
        await button('Confirm').click();

        await expect.poll(() => onClose).toHaveBeenCalledOnce();
    });

    it('removes the dates of bottles that have some', async () => {
        const { onClose } = await showDialog([dated]);
        const sent = answerRequests(updated());

        await button('Remove the dates').click();

        await expect.poll(() => onClose).toHaveBeenCalledOnce();
        expect(sent[0].body).toEqual({
            ids: ['dated'],
            changes: { drinkFrom: null, drinkBefore: null }
        });
    });

    it('offers no dates to remove without any, and cancels the choice before the dialog', async () => {
        const { onClose } = await showDialog([undated]);
        const sent = answerRequests();

        await expect.element(button('Remove the dates')).not.toBeInTheDocument();
        await choose.click();
        await expect.element(choose).toHaveAttribute('aria-expanded', 'true');
        await button('Cancel').click();
        await expect.element(from).not.toBeInTheDocument();
        expect(onClose).not.toHaveBeenCalled();
        await button('Cancel').click();

        expect(onClose).toHaveBeenCalledOnce();
        expect(sent).toEqual([]);
    });
});
