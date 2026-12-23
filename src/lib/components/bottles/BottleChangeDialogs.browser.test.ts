import { createRawSnippet, type ComponentProps } from 'svelte';
import { SvelteSet } from 'svelte/reactivity';
import { describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { show, toast } from '../../../test/browser/render.svelte';
import { answerRequests, apiRefusal } from '../../../test/browser/requests';
import BottleChangeDialogs from './BottleChangeDialogs.svelte';
import { BottleDialogs } from './bottle-dialogs.svelte.js';

type Bottle = ComponentProps<typeof BottleChangeDialogs>['dialogs']['status'][number];

const bottle = (id: string): Bottle => ({
    id,
    availability: 'available',
    drinkFrom: null,
    drinkBefore: null,
    optimum: null,
    storageCase: null
});
const bottles = [bottle('first'), bottle('second')];

const noCases = () => [Response.json([]), Response.json([]), Response.json({})];
const updated = () => Response.json({ bottles: [] });

const kinds = [
    {
        kind: 'status',
        name: /^Change the status of/,
        answers: () => [],
        send: 'Confirm'
    },
    { kind: 'moving', name: /^Change location/, answers: noCases, send: 'Confirm' },
    { kind: 'dating', name: 'Drinking window', answers: () => [], send: /^This year/ }
] as const;

async function showDialogs() {
    const selection = new SvelteSet(['first', 'second', 'third']);
    const reload = vi.fn();
    const dialogs = new BottleDialogs<Bottle>(selection, reload);
    await show(BottleChangeDialogs, {
        dialogs,
        children: createRawSnippet((shown: () => Bottle[]) => ({
            render: () => `<p data-testid="bottles">${shown().map(({ id }) => id)}</p>`
        }))
    });
    return { dialogs, selection, reload };
}

describe('BottleChangeDialogs', () => {
    it.for(kinds)(
        'changes the bottles of `$kind`, then closes and reloads the list',
        async (test) => {
            const { dialogs, selection, reload } = await showDialogs();
            const dialog = page.getByRole('dialog', { name: test.name });
            const sent = answerRequests(...test.answers(), updated());

            dialogs[test.kind] = bottles;
            await expect.element(dialog.getByTestId('bottles')).toHaveTextContent('first,second');
            await dialog.getByRole('button', { name: test.send }).click();

            await expect.element(dialog).not.toBeInTheDocument();
            expect(dialogs[test.kind]).toEqual([]);
            expect(reload).toHaveBeenCalledOnce();
            expect([...selection]).toEqual([]);
            expect(sent.at(-1)?.body).toMatchObject({ ids: ['first', 'second'] });
        }
    );

    it.for(kinds)('keeps the bottles of `$kind` that still exist, to try again', async (test) => {
        const { dialogs, selection, reload } = await showDialogs();
        const dialog = page.getByRole('dialog', { name: test.name });
        const sent = answerRequests(
            ...test.answers(),
            apiRefusal(404, 'not_found', { ids: ['first'] }),
            updated()
        );

        dialogs[test.kind] = bottles;
        await dialog.getByRole('button', { name: test.send }).click();
        await expect.element(toast(/1 of these bottles no longer exists/)).toBeVisible();
        expect(dialogs[test.kind]).toEqual([bottles[1]]);
        expect([...selection]).toEqual(['second', 'third']);
        expect(reload).toHaveBeenCalledOnce();
        await dialog.getByRole('button', { name: test.send }).click();

        await expect.element(dialog).not.toBeInTheDocument();
        expect(sent.at(-1)?.body).toMatchObject({ ids: ['second'] });
    });

    it.for(kinds)('closes `$kind` without a change once cancelled', async (test) => {
        const { dialogs, selection, reload } = await showDialogs();
        const dialog = page.getByRole('dialog', { name: test.name });
        answerRequests(...test.answers());

        dialogs[test.kind] = bottles;
        await dialog.getByRole('button', { name: 'Cancel' }).click();

        await expect.element(dialog).not.toBeInTheDocument();
        expect(reload).not.toHaveBeenCalled();
        expect(selection.size).toBe(3);
    });
});
