import { describe, expect, it } from 'vitest';
import { page } from 'vitest/browser';
import { ADMIN_SETTINGS } from '#lib/shared/dependencies.js';
import { show, toast } from '../../../../test/browser/render.svelte';
import { answerRequests, apiRefusal } from '../../../../test/browser/requests';
import { navigation } from '../../../../test/browser/sveltekit.svelte';
import SessionTimeoutDialog from './SessionTimeoutDialog.svelte';

const dialog = page.getByRole('dialog', { name: 'Session timeout' });
const hours = dialog.getByRole('spinbutton', { name: 'Timeout (hours)' });
const save = dialog.getByRole('button', { name: 'Save' });

const open = () => show(SessionTimeoutDialog, { open: true, hours: 12 });
const saved = () => Response.json({ sessionTimeoutHours: 48 });

describe('SessionTimeoutDialog', () => {
    it('saves the duration once, closes, and has the page read the settings again', async () => {
        const props = await open();
        const answer = Promise.withResolvers<Response>();
        const sent = answerRequests(answer.promise);

        await expect.element(hours).toHaveValue(12);
        await hours.fill('48');
        await save.click();
        await expect.element(save).toBeDisabled();
        answer.resolve(saved());

        await expect.element(toast('Session timeout updated to 48 hours')).toBeVisible();
        await expect.element(dialog).not.toBeInTheDocument();
        expect(props.open).toBe(false);
        expect(sent).toEqual([
            { method: 'PUT', url: '/api/settings', body: { sessionTimeoutHours: 48 } }
        ]);
        expect(navigation.invalidate).toHaveBeenCalledWith(ADMIN_SETTINGS);
    });

    it.each([
        ['a refusal', apiRefusal(422, 'invalid_body'), 'Some values are invalid.'],
        ['a lost network', 'lost' as const, /server could not be reached/]
    ])('says why after %s, and keeps the duration for another try', async (_, answer, message) => {
        await open();
        const sent = answerRequests(answer, saved());

        await hours.fill('48');
        await save.click();
        await expect.element(dialog.getByRole('alert')).toMatchTextContent(message);
        await expect.element(hours).toHaveValue(48);
        expect(navigation.invalidate).not.toHaveBeenCalled();
        await save.click();

        await expect.element(dialog).not.toBeInTheDocument();
        expect(sent[1]).toEqual(sent[0]);
    });

    it.each(['', '0', '169', '1.5'])(
        'does not save "%s", and says what it takes',
        async (typed) => {
            await open();

            await hours.fill(typed);

            await expect.element(save).toBeDisabled();
            await expect
                .element(hours)
                .toHaveAccessibleDescription('Enter a whole number between 1 and 168.');
            await hours.fill('168');
            await expect.element(save).toBeEnabled();
        }
    );

    it('starts again from the saved duration, without the error, after a cancel', async () => {
        const props = await open();
        answerRequests('lost');
        const error = dialog.getByText(/server could not be reached/);

        await hours.fill('48');
        await save.click();
        await expect.element(error).toBeVisible();
        await dialog.getByRole('button', { name: 'Cancel' }).click();
        await expect.element(dialog).not.toBeInTheDocument();
        props.open = true;

        await expect.element(hours).toHaveValue(12);
        await expect.element(error).not.toBeInTheDocument();
    });

    it.each([
        ['success', saved(), 'Session timeout updated to 48 hours'],
        ['refusal', apiRefusal(500, 'internal_error'), /^\s*Session timeout: Something went wrong/]
    ])(
        'tells a %s that comes once cancelled, and leaves the dialog opened since',
        async (_, late, told) => {
            const props = await open();
            // As the page does, once it has read the settings again
            navigation.invalidate.mockImplementation(async () => void (props.hours = 48));
            const answer = Promise.withResolvers<Response>();
            answerRequests(answer.promise);

            await hours.fill('48');
            await save.click();
            await dialog.getByRole('button', { name: 'Cancel' }).click();
            await expect.element(dialog).not.toBeInTheDocument();
            props.open = true;
            await hours.fill('72');
            answer.resolve(late);

            await expect.element(toast(told)).toBeVisible();
            await expect.element(save).toBeEnabled();
            await expect.element(hours).toHaveValue(72);
            await expect.element(dialog.getByRole('alert')).not.toBeInTheDocument();
        }
    );

    it('shows the duration saved since it opened again, while nothing else is typed', async () => {
        const props = await open();
        navigation.invalidate.mockImplementation(async () => void (props.hours = 48));
        const answer = Promise.withResolvers<Response>();
        answerRequests(answer.promise);

        await hours.fill('48');
        await save.click();
        await dialog.getByRole('button', { name: 'Cancel' }).click();
        await expect.element(dialog).not.toBeInTheDocument();
        props.open = true;
        await expect.element(hours).toHaveValue(12);
        answer.resolve(saved());

        await expect.element(hours).toHaveValue(48);
    });
});
