import type { ComponentProps } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { show, toast } from '../../../test/browser/render.svelte';
import { answerRequests, apiRefusal } from '../../../test/browser/requests';
import BottleStatusDialog from './BottleStatusDialog.svelte';

const dialog = page.getByRole('dialog');
const status = dialog.getByRole('combobox', { name: 'Change status to:' });
const date = dialog.getByRole('textbox', { name: 'Consumed date' });
const note = dialog.getByRole('textbox', { name: 'Notes (optional)' });
const confirm = dialog.getByRole('button', { name: 'Confirm' });
const cancel = dialog.getByRole('button', { name: 'Cancel' });

const bottles = (...ids: string[]) => ids.map((id) => ({ id, availability: 'available' }));

function showDialog(props: Partial<ComponentProps<typeof BottleStatusDialog>> = {}) {
    return show(BottleStatusDialog, {
        bottles: bottles('first', 'second'),
        onClose: vi.fn(),
        onSaved: vi.fn(),
        onMissing: vi.fn(),
        ...props
    });
}

const updated = () => Response.json({ bottles: [] });

afterEach(() => vi.useRealTimers());

describe('BottleStatusDialog', () => {
    it('proposes a consumption today', async () => {
        vi.setSystemTime(new Date(2026, 10, 15));
        const { onClose } = await showDialog();
        const sent = answerRequests(updated());

        await expect.element(status).toHaveTextContent('Consumed');
        await confirm.click();

        await expect.poll(() => onClose).toHaveBeenCalledOnce();
        expect(sent[0].body).toEqual({
            ids: ['first', 'second'],
            changes: { availability: 'consumed', consumedDate: '2026-11-15' }
        });
    });

    it('sends the date and the note of a consumption, then closes once the list is up to date', async () => {
        const reload = Promise.withResolvers<void>();
        const { onClose } = await showDialog({ onSaved: () => reload.promise });
        const answer = Promise.withResolvers<Response>();
        const sent = answerRequests(answer.promise);

        await date.fill('12/24/2025');
        await note.fill(' With the roast ');
        await confirm.click();
        await expect.element(dialog.getByRole('button', { name: 'Updating…' })).toBeDisabled();
        for (const control of [status, date, note, cancel]) {
            await expect.element(control).toBeDisabled();
        }
        await expect.element(dialog.getByRole('button', { name: 'Close' })).not.toBeInTheDocument();
        await userEvent.keyboard('{Escape}');
        answer.resolve(updated());
        await expect.element(toast('2 bottles updated')).toBeVisible();
        expect(onClose).not.toHaveBeenCalled();
        reload.resolve();

        await expect.poll(() => onClose).toHaveBeenCalledOnce();
        expect(sent).toEqual([
            {
                method: 'PATCH',
                url: '/api/bottles',
                body: {
                    ids: ['first', 'second'],
                    changes: { availability: 'consumed', consumedDate: '2025-12-24' },
                    addedNote: 'With the roast'
                }
            }
        ]);
    });

    it('leaves out the date and the note of a consumption once another status is chosen', async () => {
        const { onClose } = await showDialog();
        const sent = answerRequests(updated());

        await note.fill('With the roast');
        await status.click();
        await page.getByRole('option', { name: 'Out of cellar' }).click();
        await expect.element(note).not.toBeInTheDocument();
        await confirm.click();

        await expect.poll(() => onClose).toHaveBeenCalledOnce();
        expect(sent[0].body).toEqual({
            ids: ['first', 'second'],
            changes: { availability: 'out_of_cellar' }
        });
    });

    it('keeps what was typed when the server refuses it or cannot be reached, to try again', async () => {
        const { onClose, onSaved } = await showDialog();
        const sent = answerRequests(
            apiRefusal(422, 'notes_too_long', { bottles: 1, maximum: 5000 }),
            'lost',
            updated()
        );

        await date.fill('12/24/2025');
        await note.fill('With the roast');
        await confirm.click();
        await expect
            .element(toast(/The note does not fit after the notes of 1 bottle/))
            .toBeVisible();
        await confirm.click();
        await expect.element(toast(/server could not be reached/)).toBeVisible();
        await expect.element(note).toHaveValue('With the roast');
        await expect.element(date).toHaveValue('12/24/2025');
        await expect.element(cancel).toBeEnabled();
        expect(onSaved).not.toHaveBeenCalled();
        expect(onClose).not.toHaveBeenCalled();
        await confirm.click();

        await expect.poll(() => onClose).toHaveBeenCalledOnce();
        expect(sent[2]).toEqual(sent[0]);
    });

    it('stays open for the bottles left when another was deleted elsewhere', async () => {
        const onClose = vi.fn();
        const props = await showDialog({
            onClose,
            onMissing: (ids) => {
                props.bottles = props.bottles.filter(({ id }) => !ids.includes(id));
            }
        });
        const sent = answerRequests(apiRefusal(404, 'not_found', { ids: ['first'] }), updated());

        await note.fill('With the roast');
        await confirm.click();
        await expect.element(toast(/1 of these bottles no longer exists/)).toBeVisible();
        await expect.element(dialog).toHaveAccessibleName('Change the status of 1 bottle');
        await expect.element(note).toHaveValue('With the roast');
        expect(onClose).not.toHaveBeenCalled();
        await confirm.click();

        await expect.poll(() => onClose).toHaveBeenCalledOnce();
        expect(sent[1].body).toMatchObject({ ids: ['second'], addedNote: 'With the roast' });
    });

    it('proposes another status when the bottles left already have the one chosen', async () => {
        const [first] = bottles('first');
        const props = await showDialog({
            bottles: [first, { id: 'second', availability: 'out_of_cellar' }]
        });

        await status.click();
        await page.getByRole('option', { name: 'Available' }).click();
        await expect.element(status).toHaveTextContent('Available');
        props.bottles = [first];

        await expect.element(status).toHaveTextContent('Consumed');
    });

    it('offers consumed bottles to go back to the cellar, or out of it', async () => {
        await showDialog({ bottles: [{ id: 'drunk', availability: 'consumed' }] });

        await expect.element(status).toHaveTextContent('Available');
        await expect.element(note).not.toBeInTheDocument();
        await status.click();

        await expect.element(page.getByRole('option', { name: 'Out of cellar' })).toBeVisible();
        await expect
            .element(page.getByRole('option', { name: 'Consumed' }))
            .not.toBeInTheDocument();
    });

    it('changes nothing once cancelled, or closed from the keyboard', async () => {
        const { onClose } = await showDialog();
        const sent = answerRequests();

        await note.fill('With the roast');
        await cancel.click();
        expect(onClose).toHaveBeenCalledOnce();
        await userEvent.keyboard('{Escape}');

        expect(onClose).toHaveBeenCalledTimes(2);
        expect(sent).toEqual([]);
    });
});
