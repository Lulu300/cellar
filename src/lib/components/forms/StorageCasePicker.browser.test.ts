import { describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { show, toast } from '../../../test/browser/render.svelte';
import { answerRequests } from '../../../test/browser/requests';
import StorageCasePicker from './StorageCasePicker.svelte';

const field = page.getByRole('combobox', { name: 'Storage case' });
const button = (name: string) => page.getByRole('button', { name });
const split = button('Split between cases');
const refresh = button('Refresh suggestion');
const single = button('Use a single case');
const addCase = page.getByRole('combobox', { name: 'Add case' });
const count = (name: RegExp) => page.getByRole('spinbutton', { name });
const NOT_LOADED = 'The storage cases could not be loaded.';

const storageCase = (name: string, capacity: number) => ({
    id: name.toLowerCase(),
    name,
    capacity,
    containerId: name[0].toLowerCase()
});
const cases = [storageCase('A1', 6), storageCase('A2', 6), storageCase('B1', 3)];

/** The answers to the cases, their containers and the bottles that they hold. */
const loads = (rows = cases, used: Record<string, number> = { a1: 5 }) => [
    Response.json(rows),
    Response.json(['A', 'B'].map((name) => ({ id: name.toLowerCase(), name }))),
    Response.json(used)
];

async function showPicker(
    props: { quantity?: number; storageCaseId?: string; existing?: string[] } = {},
    answers: Parameters<typeof answerRequests> = loads()
) {
    answerRequests(...answers);
    const onChange = vi.fn();
    const shown = await show(StorageCasePicker, {
        storageCaseId: '',
        invalidSplit: false,
        quantity: 4,
        existing: [],
        error: undefined as string | undefined,
        onChange,
        ...props
    });
    await expect.element(field).toBeVisible();
    return { props: shown, onChange };
}

/** The split that the form would send. */
const allocations = () =>
    JSON.parse(document.querySelector<HTMLInputElement>('input[name="allocations"]')!.value);

describe('StorageCasePicker', () => {
    it('shows how full the case chosen is', async () => {
        const { props } = await showPicker({ quantity: 1 });

        await field.fill('A1');
        await userEvent.keyboard('{Enter}');

        expect(props.storageCaseId).toBe('a1');
        await expect.element(page.getByText('5 of 6 places used')).toBeVisible();
        await expect.element(page.getByText('1 free')).toBeVisible();
        // A single bottle goes in a single case
        await expect.element(split).not.toBeInTheDocument();
    });

    it('splits the purchase from the case chosen, and sends each count once they add up', async () => {
        const { props, onChange } = await showPicker({ storageCaseId: 'a2' });

        await split.click();
        expect(allocations()).toEqual([
            { caseId: 'a2', quantity: 3 },
            { caseId: 'a1', quantity: 1 }
        ]);
        expect(props.invalidSplit).toBe(false);
        expect(onChange).toHaveBeenCalledOnce();
        await expect.element(page.getByText('4 of 4 bottles assigned')).toBeVisible();

        await count(/^A2/).fill('2');
        await expect.element(page.getByText('3 of 4 bottles assigned')).toBeVisible();
        expect(props.invalidSplit).toBe(true);
        await addCase.click();
        await page.getByRole('option', { name: 'B1: 3 free' }).click();

        await expect.element(count(/^B1/)).toHaveValue(1);
        expect(props.invalidSplit).toBe(false);
        expect(allocations()).toHaveLength(3);
        // Every case with room is in the split
        await expect.element(addCase).not.toBeInTheDocument();
        expect(onChange).toHaveBeenCalledTimes(3);
    });

    it('refuses more bottles than a case has places for, and a split in one case', async () => {
        const { props, onChange } = await showPicker({ existing: ['a2'] });
        await split.click();
        // With no case chosen, the split starts where the wine is already.
        expect(allocations()[0]).toEqual({ caseId: 'a2', quantity: 3 });

        await count(/^A1/).fill('2');
        await count(/^A2/).fill('2');
        await expect
            .element(page.getByText('Enter a whole number of bottles between 1 and 1.'))
            .toBeVisible();
        await expect.element(count(/^A1/)).toHaveAttribute('aria-invalid', 'true');
        await expect.element(count(/^A2/)).toHaveAttribute('aria-invalid', 'false');
        expect(props.invalidSplit).toBe(true);

        onChange.mockClear();
        await button('Remove the case A1').click();
        expect(onChange).toHaveBeenCalledOnce();
        await count(/^A2/).fill('4');
        await expect.element(page.getByText('Choose at least two cases.')).toBeVisible();
        expect(props.invalidSplit).toBe(true);
    });

    it('says when the free places are too few, and why the server refused the split', async () => {
        const { props } = await showPicker({ quantity: 20 });

        await split.click();
        const shortage = page.getByText('There is not enough space for the whole purchase.');
        await expect.element(shortage).toBeVisible();
        expect(props.invalidSplit).toBe(true);
        props.error = 'The case A2 is full.';

        await expect.element(page.getByText('The case A2 is full.')).toBeVisible();
        await expect.element(shortage).not.toBeInTheDocument();
    });

    it('suggests again from the places left now, without the case deleted meanwhile', async () => {
        const { props } = await showPicker({ storageCaseId: 'a1' });
        await split.click();
        const cases = Promise.withResolvers<Response>();
        const [rows, ...others] = loads([storageCase('A2', 6), storageCase('B1', 3)], { a2: 4 });
        answerRequests(cases.promise, ...others);

        await refresh.click();
        for (const control of [refresh, single, count(/^A1/)]) {
            await expect.element(control).toBeDisabled();
        }
        expect(props.invalidSplit).toBe(true);
        cases.resolve(rows);

        await expect.element(count(/^B1/)).toHaveValue(2);
        expect(allocations()).toEqual([
            { caseId: 'a2', quantity: 2 },
            { caseId: 'b1', quantity: 2 }
        ]);
        expect(props.invalidSplit).toBe(false);
        expect(props.storageCaseId).toBe('');
    });

    it('keeps the split when the places cannot be read again', async () => {
        const { props } = await showPicker({ storageCaseId: 'a1' });
        await split.click();
        const [, ...others] = loads();
        answerRequests('lost', ...others);

        await refresh.click();

        await expect.element(toast(new RegExp(NOT_LOADED))).toBeVisible();
        await expect.element(refresh).toBeEnabled();
        expect(allocations()).toHaveLength(2);
        expect(props.invalidSplit).toBe(false);
    });

    it('goes back to the single case chosen before', async () => {
        const { props, onChange } = await showPicker({ storageCaseId: 'a2' });
        await split.click();
        onChange.mockClear();
        await single.click();

        await expect.element(field).toHaveValue('A2');
        expect(document.querySelector('input[name="allocations"]')).toBeNull();
        expect(props.invalidSplit).toBe(false);
        expect(onChange).toHaveBeenCalledOnce();
    });

    it('says that the cases could not be loaded, and lets the bottle go in none', async () => {
        const [, ...others] = loads();
        await showPicker({}, ['lost', ...others]);

        await expect.element(toast(new RegExp(NOT_LOADED))).toBeVisible();
        await expect.element(field).toBeEnabled();
        await expect.element(split).not.toBeInTheDocument();
    });
});
