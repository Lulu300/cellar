import { describe, expect, it } from 'vitest';
import { page } from 'vitest/browser';
import { show, toast } from '../../../../test/browser/render.svelte';
import { answerRequests, apiRefusal } from '../../../../test/browser/requests';
import AccessCodeDialog from './AccessCodeDialog.svelte';

const dialog = page.getByRole('dialog', { name: 'Change access code' });
const currentCode = dialog.getByLabelText('Current access code');
const newCode = dialog.getByLabelText('New access code');
const confirmation = dialog.getByLabelText('Confirm access code');
const change = dialog.getByRole('button', { name: 'Change access code' });
const cancel = dialog.getByRole('button', { name: 'Cancel' });

const open = () => show(AccessCodeDialog, { open: true });

const tooManyAttempts = () =>
    Response.json(
        { error: { code: 'too_many_attempts', message: '', details: { retryAfter: 30 } } },
        { status: 429, headers: { 'Retry-After': '30' } }
    );

async function fill(current: string, code: string, confirmed = code) {
    await currentCode.fill(current);
    await newCode.fill(code);
    await confirmation.fill(confirmed);
}

describe('AccessCodeDialog', () => {
    it('sends the change once, without the spaces around the codes, then closes and forgets them', async () => {
        const props = await open();
        const answer = Promise.withResolvers<Response>();
        const sent = answerRequests(answer.promise);

        await expect.element(change).toBeDisabled();
        await expect.element(change).toHaveAccessibleDescription(/Fill in the three fields/);
        await fill(' old-code ', ' new-code ', 'new-code');
        await change.click();
        await expect.element(dialog.getByRole('button', { name: 'Updating…' })).toBeDisabled();
        answer.resolve(new Response(null, { status: 204 }));

        await expect.element(toast('Access code changed successfully')).toBeVisible();
        await expect.element(dialog).not.toBeInTheDocument();
        expect(sent).toEqual([
            {
                method: 'PUT',
                url: '/api/access-code',
                body: { currentCode: 'old-code', newCode: 'new-code' }
            }
        ]);
        props.open = true;
        for (const field of [currentCode, newCode, confirmation]) {
            await expect.element(field).toHaveValue('');
        }
    });

    it.each([
        ['a wrong current code', apiRefusal(403, 'wrong_access_code'), 'Invalid access code'],
        [
            'too long a current code',
            apiRefusal(422, 'invalid_body', [{ path: 'currentCode', message: 'Too big' }]),
            'Invalid access code'
        ],
        ['too many attempts', tooManyAttempts(), 'Too many attempts. Try again in 30 seconds.'],
        [
            'a restore in progress',
            apiRefusal(503, 'writes_held'),
            'Cellar is restoring a backup. Try again in a moment.'
        ],
        [
            'the end of the session',
            apiRefusal(401, 'unauthenticated'),
            'Your session has expired. Log in again.'
        ],
        ['an error of the server', apiRefusal(500, 'internal_error'), 'Error saving data'],
        ['a lost network', 'lost' as const, 'Error saving data']
    ])('says why after %s, and keeps the codes for another try', async (_, answer, message) => {
        await open();
        const sent = answerRequests(answer, new Response(null, { status: 204 }));

        await fill('old-code', 'new-code');
        await change.click();
        await expect.element(dialog.getByRole('alert')).toHaveTextContent(message);
        await expect.element(currentCode).toHaveValue('old-code');
        await expect.element(newCode).toHaveValue('new-code');
        await expect.element(confirmation).toHaveValue('new-code');
        await change.click();

        await expect.element(dialog).not.toBeInTheDocument();
        expect(sent[1]).toEqual(sent[0]);
    });

    // A request would fail the test, as it has no answer.
    it('refuses a code too short or too long, or two that differ, without asking the server', async () => {
        await open();

        await fill('old-code', ' abc ');
        await change.click();
        await expect.element(dialog).toMatchTextContent('must be at least 4 characters');
        await fill('old-code', 'a'.repeat(257));
        await change.click();
        await expect.element(dialog).toMatchTextContent('must be at most 256 characters');
        await fill('old-code', 'new-code', 'new-cod');
        await change.click();
        await expect.element(dialog.getByText('Access codes do not match')).toBeVisible();
        await expect.element(change).toBeEnabled();
    });

    it('forgets the codes and the error once cancelled', async () => {
        const props = await open();
        answerRequests(apiRefusal(403, 'wrong_access_code'));

        await fill('old-code', 'new-code');
        await change.click();
        await expect.element(dialog.getByText('Invalid access code')).toBeVisible();
        await cancel.click();
        await expect.element(dialog).not.toBeInTheDocument();
        expect(props.open).toBe(false);
        props.open = true;

        await expect.element(currentCode).toHaveValue('');
        await expect.element(newCode).toHaveValue('');
        await expect.element(dialog.getByText('Invalid access code')).not.toBeInTheDocument();
    });

    it.each([
        [
            'refusal',
            apiRefusal(403, 'wrong_access_code'),
            'Change access code: Invalid access code'
        ],
        ['success', new Response(null, { status: 204 }), 'Access code changed successfully']
    ])(
        'tells a %s that comes once cancelled, and leaves the dialog opened since',
        async (_, late, told) => {
            const props = await open();
            const answer = Promise.withResolvers<Response>();
            answerRequests(answer.promise);

            await fill('old-code', 'new-code');
            await change.click();
            await cancel.click();
            await expect.element(dialog).not.toBeInTheDocument();
            props.open = true;
            await fill('typed', 'since-then');
            answer.resolve(late);

            await expect.element(toast(told)).toBeVisible();
            await expect.element(change).toBeEnabled();
            await expect.element(currentCode).toHaveValue('typed');
            await expect.element(newCode).toHaveValue('since-then');
            await expect.element(dialog.getByRole('alert')).not.toBeInTheDocument();
        }
    );

    it('does not call the code wrong when Cellar is opened at another address', async () => {
        await open();
        answerRequests(apiRefusal(403, 'cross_site_request'));

        await fill('old-code', 'new-code');
        await change.click();

        await expect.element(dialog.getByText(/came from another site/)).toBeVisible();
        await expect.element(currentCode).toHaveValue('old-code');
        await expect.element(newCode).toHaveValue('new-code');
        await expect.element(confirmation).toHaveValue('new-code');
    });
});
