import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { useLocale } from '../../../test/locale';
import { show } from '../../../test/browser/render.svelte';
import LocaleDateInput from './LocaleDateInput.svelte';

const field = page.getByRole('textbox');
const calendar = page.getByRole('button', { name: 'Open the calendar' });
/** The field that the form sends, and that the browser's calendar fills in. */
const sentField = () => document.querySelector<HTMLInputElement>('input[type="date"]')!;

const showInput = (value = '', disabled = false) =>
    show(LocaleDateInput, { value, name: 'purchaseDate', disabled });

describe('LocaleDateInput', () => {
    it('gives the form the date typed, in the order of the language', async () => {
        const props = await showInput();

        await field.fill('3/5/2024');
        await userEvent.tab();
        await expect.element(field).toHaveValue('03/05/2024');
        expect(props.value).toBe('2024-03-05');
        expect(sentField()).toMatchObject({ name: 'purchaseDate', value: '2024-03-05' });
        await field.fill('');

        expect(props.value).toBe('');
        expect(sentField().value).toBe('');
    });

    it('reads the day first in French', async () => {
        useLocale('fr');
        const props = await showInput('2024-12-25');

        await expect.element(field).toHaveValue('25/12/2024');
        await field.fill('03/05/2024');

        expect(props.value).toBe('2024-05-03');
    });

    it('goes back to its date when the field is left with a text that is not one', async () => {
        const props = await showInput('2024-12-25');

        await field.fill('02/31/2024');
        expect(props.value).toBe('2024-12-25');
        await userEvent.tab();

        await expect.element(field).toHaveValue('12/25/2024');
    });

    it('takes the date of the calendar, and tells the form', async () => {
        const showPicker = vi
            .spyOn(HTMLInputElement.prototype, 'showPicker')
            .mockImplementation(() => {});
        const props = await showInput('2024-12-25');
        const heard = vi.fn();
        document.body.addEventListener('input', heard);
        onTestFinished(() => document.body.removeEventListener('input', heard));

        await calendar.click();
        expect(showPicker.mock.contexts).toEqual([sentField()]);
        await field.fill('01/02/2024');
        await expect
            .poll(() => heard.mock.calls.map(([event]) => event.target))
            .toContain(sentField());
        await userEvent.tab();
        sentField().value = '2025-01-31';
        sentField().dispatchEvent(new Event('input', { bubbles: true }));

        await expect.element(field).toHaveValue('01/31/2025');
        expect(props.value).toBe('2025-01-31');
    });

    it('takes nothing while disabled', async () => {
        await showInput('2024-12-25', true);

        for (const control of [field, calendar]) await expect.element(control).toBeDisabled();
        expect(sentField().disabled).toBe(true);
    });

    // BUG-46: "1/25/2024" is a date too, so the text is rewritten and the caret goes to its end.
    it.fails.each([
        ['month', 'en', 2, '2024-11-25'],
        ['day', 'en', 5, '2024-12-21'],
        ['day', 'fr', 2, '2024-12-21'],
        ['month', 'fr', 5, '2024-11-25']
    ] as const)('lets the %s be corrected with Backspace (%s)', async (_, locale, caret, date) => {
        useLocale(locale);
        const props = await showInput('2024-12-25');

        await field.click();
        (field.element() as HTMLInputElement).setSelectionRange(caret, caret);
        await userEvent.keyboard('{Backspace}1');
        await userEvent.tab();

        expect(props.value).toBe(date);
    });
});
