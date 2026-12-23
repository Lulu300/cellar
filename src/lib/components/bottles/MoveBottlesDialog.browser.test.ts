import type { ComponentProps } from 'svelte';
import { describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { show, toast } from '../../../test/browser/render.svelte';
import { answerRequests, apiRefusal } from '../../../test/browser/requests';
import MoveBottlesDialog from './MoveBottlesDialog.svelte';

const dialog = page.getByRole('dialog', { name: /^Change location/ });
const storageCase = dialog.getByRole('combobox', { name: 'Storage case' });
const option = (name: string) => page.getByRole('option', { name });
const confirm = dialog.getByRole('button', { name: 'Confirm' });
const clear = dialog.getByRole('button', { name: 'Clear the chosen location' });

const bottle = (id: string, caseId: string | null = 'left', availability = 'available') => ({
    id,
    availability,
    storageCase: caseId ? { id: caseId } : null
});

function showDialog(props: Partial<ComponentProps<typeof MoveBottlesDialog>> = {}) {
    return show(MoveBottlesDialog, {
        bottles: [bottle('first'), bottle('second')],
        onClose: vi.fn(),
        onSaved: vi.fn(),
        onMissing: vi.fn(),
        ...props
    });
}

/** Three cases of six places: « Left » holds two bottles, « Right » three, « Low » five. */
const cases = () => [
    Response.json(
        ['Left', 'Right', 'Low'].map((name, position) => ({
            id: name.toLowerCase(),
            name,
            containerId: 'rack',
            capacity: 6,
            position
        }))
    ),
    Response.json([{ id: 'rack', name: 'Rack', position: 0 }]),
    Response.json({ left: 2, right: 3, low: 5 })
];
const updated = () => Response.json({ bottles: [] });

async function pick(name: string) {
    await storageCase.click();
    await option(name).click();
}

describe('MoveBottlesDialog', () => {
    it('moves the bottles to the case chosen, and says how full both cases will be', async () => {
        const sent = answerRequests(...cases(), updated());
        const { onClose, onSaved } = await showDialog();

        await expect.element(dialog).toHaveAccessibleName('Change location (2 bottles selected)');
        await pick('Right 3 free');
        await expect.element(dialog.getByText('After move: 0/6')).toBeVisible();
        await expect.element(dialog.getByText('After move: 5/6')).toBeVisible();
        await confirm.click();

        await expect.element(toast('2 bottles moved')).toBeVisible();
        await expect.poll(() => onClose).toHaveBeenCalledOnce();
        expect(onSaved).toHaveBeenCalledOnce();
        expect(sent.slice(3)).toEqual([
            {
                method: 'PATCH',
                url: '/api/bottles',
                body: { ids: ['first', 'second'], changes: { storageCaseId: 'right' } }
            }
        ]);
    });

    it('offers neither the case that the bottles leave nor one without room for them', async () => {
        answerRequests(...cases());
        await showDialog();

        await storageCase.click();

        await expect.element(option('Left Current case')).toHaveAttribute('aria-disabled', 'true');
        await expect.element(option('Low 1 free')).toHaveAttribute('aria-disabled', 'true');
        await expect.element(option('Right 3 free')).toHaveAttribute('aria-disabled', 'false');
    });

    it('takes the bottles out of any case once the case chosen is cleared', async () => {
        const sent = answerRequests(...cases(), updated());
        const { onClose } = await showDialog({ bottles: [bottle('first')] });

        await expect.element(clear).not.toBeInTheDocument();
        await pick('Right 3 free');
        await clear.click();
        await expect.element(storageCase).toMatchTextContent('Choose a case');
        await confirm.click();

        await expect.poll(() => onClose).toHaveBeenCalledOnce();
        expect(sent.at(-1)?.body).toEqual({ ids: ['first'], changes: { storageCaseId: null } });
    });

    it('keeps the case chosen when the server refuses the move or cannot be reached', async () => {
        const pending = Promise.withResolvers<Response>();
        const sent = answerRequests(...cases(), pending.promise, 'lost', updated());
        const { onClose } = await showDialog();

        await pick('Right 3 free');
        await confirm.click();
        await expect.element(storageCase).toBeDisabled();
        await expect.element(clear).toBeDisabled();
        await userEvent.keyboard('{Escape}');
        pending.resolve(
            apiRefusal(409, 'case_full', { caseName: 'Right', capacity: 6, bottles: 7 })
        );
        await expect.element(toast(/The case Right has 6 places/)).toBeVisible();
        await confirm.click();
        await expect.element(toast(/server could not be reached/)).toBeVisible();
        await expect.element(storageCase).toHaveTextContent('Right');
        expect(onClose).not.toHaveBeenCalled();
        await confirm.click();

        await expect.poll(() => onClose).toHaveBeenCalledOnce();
        expect(sent.at(-1)?.body).toMatchObject({ changes: { storageCaseId: 'right' } });
    });

    it('waits for a case with room when one is asked for, and offers to clear none', async () => {
        answerRequests(...cases());
        await showDialog({ initialCaseId: 'low' });

        await expect.element(storageCase).toHaveTextContent('Low');
        await expect
            .element(dialog.getByRole('alert'))
            .toHaveTextContent('After move: 7/6 - Case will be overfilled!');
        await expect.element(confirm).toBeDisabled();
        await expect
            .element(confirm)
            .toHaveAccessibleDescription('After move: 7/6 - Case will be overfilled!');
        await expect.element(clear).not.toBeInTheDocument();
        await pick('Right 3 free');

        await expect.element(confirm).toBeEnabled();
    });

    it('asks for another case when the one asked for is gone', async () => {
        answerRequests(...cases());
        await showDialog({ initialCaseId: 'gone' });

        await expect.element(confirm).toHaveAccessibleDescription('Choose a case');
        await expect.element(confirm).toBeDisabled();
    });

    it('waits for the cases before it takes the bottles out of theirs', async () => {
        const [list, ...rest] = cases();
        const pending = Promise.withResolvers<Response>();
        const sent = answerRequests(pending.promise, ...rest, updated());
        await showDialog();

        await expect.element(storageCase).toHaveTextContent('Loading…');
        await expect.element(confirm).toBeDisabled();
        await expect.element(confirm).toHaveAccessibleDescription('Loading…');
        pending.resolve(list);
        await expect.element(confirm).toBeEnabled();
        await expect.element(confirm).not.toHaveAccessibleDescription();
        await confirm.click();

        await expect.element(toast('2 bottles moved')).toBeVisible();
        expect(sent.at(-1)?.body).toMatchObject({ changes: { storageCaseId: null } });
    });

    it.for(['', 'right'])(
        'sends nothing while the cases could not be loaded, and loads them again (case "%s")',
        async (initialCaseId) => {
            const pending = Promise.withResolvers<Response>();
            const [, ...rest] = cases();
            answerRequests('lost', 'lost', 'lost', pending.promise, ...rest, ...cases());
            await showDialog({ initialCaseId });
            const retry = dialog.getByRole('button', { name: 'Try again' });
            const failure = 'The storage cases could not be loaded.';

            await expect.element(dialog.getByRole('alert')).toHaveTextContent(failure);
            await expect.element(confirm).toBeDisabled();
            await expect.element(confirm).toHaveAccessibleDescription(failure);
            await retry.click();
            await expect.element(confirm).toHaveAccessibleDescription('Loading…');
            // Pressed twice, it asks once.
            await userEvent.keyboard('{Enter}');
            pending.resolve(new Response(null, { status: 500 }));
            await expect.element(dialog.getByRole('alert')).toHaveTextContent(failure);
            await expect.element(retry).toHaveFocus();
            await expect.element(confirm).toBeDisabled();
            await retry.click();

            await expect.element(confirm).toBeEnabled();
            await expect.element(dialog.getByRole('alert')).not.toBeInTheDocument();
            await expect.element(storageCase).toHaveFocus();
        }
    );
});
