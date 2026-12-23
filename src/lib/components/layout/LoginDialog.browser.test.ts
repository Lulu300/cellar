import { beforeEach, describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { auth } from '#lib/stores/auth.svelte.js';
import { show, toast } from '../../../test/browser/render.svelte';
import { answerRequests, apiRefusal } from '../../../test/browser/requests';
import { navigation, page as appPage } from '../../../test/browser/sveltekit.svelte';
import LoginDialog from './LoginDialog.svelte';
import { askToLogIn } from './login-prompt';

const tooManyAttempts = () =>
    Response.json(
        { error: { code: 'too_many_attempts', message: '', details: { retryAfter: 30 } } },
        { status: 429, headers: { 'Retry-After': '30' } }
    );

async function open(openEditor?: () => void) {
    const oncancel = vi.fn();
    await show(LoginDialog, { oncancel });
    askToLogIn(openEditor);
    return oncancel;
}

// A login lasts from one test to the next.
beforeEach(() => auth.markLoggedOut());

// First: once a code is set, the file keeps it, and the dialog no longer asks for one.
describe('LoginDialog, before any access code is set', () => {
    const dialog = page.getByRole('dialog', { name: 'Choose an access code' });
    const code = dialog.getByLabelText('New access code');
    const confirmation = dialog.getByLabelText('Confirm access code');
    const setupToken = dialog.getByRole('textbox', { name: 'Setup token' });
    const save = dialog.getByRole('button', { name: 'Save' });
    const error = dialog.getByRole('alert');

    beforeEach(() => {
        appPage.data = { ...appPage.data, accessCodeSet: false };
    });

    // A request would fail the test, as it has no answer.
    it('refuses a short code, two that differ or no setup token, without asking the server', async () => {
        await open();

        await expect.element(save).toBeDisabled();
        await code.fill('abc');
        await save.click();
        await expect.element(error).toMatchTextContent(/at least 4 characters/);
        await code.fill('a-code');
        await confirmation.fill('another');
        await save.click();
        await expect.element(error).toHaveTextContent('Access codes do not match');
        await confirmation.fill('a-code');
        await save.click();
        await expect.element(error).toHaveTextContent('Please enter the setup token');
        await expect.element(code).toHaveValue('a-code');
    });

    it.each([
        ['a wrong token', apiRefusal(403, 'wrong_setup_token'), 'Invalid setup token'],
        ['too many attempts', tooManyAttempts(), 'Too many attempts. Try again in 30 seconds.'],
        [
            'an error of the server',
            apiRefusal(500, 'internal_error'),
            'An error occurred during login'
        ],
        ['a lost network', 'lost' as const, 'An error occurred during login']
    ])('says why after %s, and keeps what was typed', async (_, answer, message) => {
        await open();
        const sent = answerRequests(answer);

        await code.fill(' a-code ');
        await confirmation.fill('a-code');
        await setupToken.fill('TEST-TEST-TEST');
        await save.click();

        await expect.element(error).toHaveTextContent(message);
        await expect.element(code).toHaveValue(' a-code ');
        await expect.element(confirmation).toHaveValue('a-code');
        await expect.element(setupToken).toHaveValue('TEST-TEST-TEST');
        await expect.element(save).toBeEnabled();
        expect(auth.isAuthenticated).toBe(false);
        expect(sent).toEqual([
            {
                method: 'POST',
                url: '/api/access-code',
                body: { newCode: 'a-code', setupToken: 'TEST-TEST-TEST' }
            }
        ]);
    });

    // BUG-37
    it.fails('does not call the token wrong when Cellar is opened at another address', async () => {
        await open();
        answerRequests(apiRefusal(403, 'cross_site_request'));

        await code.fill('a-code');
        await confirmation.fill('a-code');
        await setupToken.fill('TEST-TEST-TEST');
        await save.click();

        await expect.element(error).toBeVisible();
        expect(error.element().textContent).toMatch(/came from another site/);
        await expect.element(code).toHaveValue('a-code');
        await expect.element(setupToken).toHaveValue('TEST-TEST-TEST');
    });

    it('asks for the code that someone else chose in the meantime', async () => {
        await open();
        answerRequests(apiRefusal(409, 'access_code_already_set'));

        await code.fill('a-code');
        await confirmation.fill('a-code');
        await setupToken.fill('TEST-TEST-TEST');
        await save.click();

        const login = page.getByRole('dialog', { name: 'Access code required' });
        await expect
            .element(login.getByRole('alert'))
            .toHaveTextContent('An access code has already been chosen. Log in with it.');
        await expect.element(login.getByLabelText('Access code')).toHaveValue('');
        await expect.element(setupToken).not.toBeInTheDocument();
    });
});

describe('LoginDialog', () => {
    const dialog = page.getByRole('dialog', { name: 'Access code required' });
    const code = dialog.getByLabelText('Access code');
    const logIn = dialog.getByRole('button', { name: 'Login' });
    const error = dialog.getByRole('alert');
    const accepted = () => Response.json({ valid: true });
    const refused = () => Response.json({ valid: false });

    it('sends the code once, and opens what asked for it once the page is read again', async () => {
        appPage.url = new URL('/wines?login&view=list', location.href);
        const refreshed = Promise.withResolvers<void>();
        navigation.goto.mockReturnValue(refreshed.promise);
        const openEditor = vi.fn();
        const oncancel = await open(openEditor);
        const answer = Promise.withResolvers<Response>();
        const sent = answerRequests(answer.promise);

        await code.fill(' a-code ');
        await userEvent.keyboard('{Enter}{Enter}');
        answer.resolve(accepted());

        await expect.element(toast('Successfully logged in')).toBeVisible();
        await expect.element(dialog).not.toBeInTheDocument();
        expect(auth.isAuthenticated).toBe(true);
        expect(sent).toEqual([
            { method: 'POST', url: '/api/access-code', body: { code: 'a-code' } }
        ]);
        expect(navigation.goto).toHaveBeenCalledExactlyOnceWith(
            new URL('/wines?view=list', location.href),
            { replace: true, reset: false, refreshAll: true }
        );
        expect(openEditor).not.toHaveBeenCalled();
        refreshed.resolve();
        await expect.poll(() => openEditor).toHaveBeenCalledOnce();
        expect(oncancel).not.toHaveBeenCalled();
    });

    it('erases a wrong code, and still opens what asked for it after the right one', async () => {
        const openEditor = vi.fn();
        await open(openEditor);
        answerRequests(refused(), accepted());

        await code.fill('wrong');
        await logIn.click();
        await expect.element(error).toHaveTextContent('Invalid access code');
        await expect.element(code).toHaveValue('');
        await expect.element(logIn).toBeDisabled();
        await code.fill('a-code');
        await logIn.click();

        await expect.poll(() => openEditor).toHaveBeenCalledOnce();
    });

    it('leaves the editor closed when the page has changed since', async () => {
        const refreshed = Promise.withResolvers<void>();
        navigation.goto.mockReturnValue(refreshed.promise);
        const openEditor = vi.fn();
        await open(openEditor);
        answerRequests(accepted());

        await code.fill('a-code');
        await logIn.click();
        await expect.element(dialog).not.toBeInTheDocument();
        appPage.url = new URL('/producers', location.href);
        refreshed.resolve();
        await refreshed.promise;

        expect(openEditor).not.toHaveBeenCalled();
    });

    it('leaves the editor closed when cancelled before the login is accepted', async () => {
        const openEditor = vi.fn();
        const oncancel = await open(openEditor);
        const answer = Promise.withResolvers<Response>();
        answerRequests(answer.promise);

        await code.fill('a-code');
        await logIn.click();
        await dialog.getByRole('button', { name: 'Cancel' }).click();
        answer.resolve(accepted());

        await expect.element(toast('Successfully logged in')).toBeVisible();
        await expect.poll(() => navigation.goto).toHaveBeenCalledOnce();
        expect(oncancel).toHaveBeenCalledOnce();
        expect(openEditor).not.toHaveBeenCalled();
    });

    it('stays open, with the code, after a click beside it', async () => {
        const oncancel = await open();
        const sent = answerRequests(refused());

        await code.fill('a-code');
        await userEvent.click(document.body, { position: { x: 5, y: 5 }, force: true });
        await logIn.click();

        await expect.element(error).toBeVisible();
        expect(sent).toMatchObject([{ body: { code: 'a-code' } }]);
        expect(oncancel).not.toHaveBeenCalled();
    });

    it('says how long to wait after too many attempts, and keeps the code', async () => {
        await open();
        answerRequests(tooManyAttempts());

        await code.fill('a-code');
        await logIn.click();

        await expect
            .element(error)
            .toHaveTextContent('Too many attempts. Try again in 30 seconds.');
        await expect.element(code).toHaveValue('a-code');
        expect(auth.isAuthenticated).toBe(false);
    });

    it('keeps the code while a backup is restored, for another try', async () => {
        await open();
        answerRequests(apiRefusal(503, 'writes_held'), accepted());

        await code.fill('a-code');
        await logIn.click();
        await expect.element(error).toMatchTextContent(/is restoring a backup/);
        await logIn.click();

        await expect.element(dialog).not.toBeInTheDocument();
        expect(auth.isAuthenticated).toBe(true);
    });

    it('forgets the code and the error once cancelled', async () => {
        const oncancel = await open();
        answerRequests(refused());

        await code.fill('wrong');
        await logIn.click();
        await expect.element(error).toBeVisible();
        await code.fill('typed');
        await dialog.getByRole('button', { name: 'Cancel' }).click();
        await expect.element(dialog).not.toBeInTheDocument();
        expect(oncancel).toHaveBeenCalledOnce();
        askToLogIn();
        await expect.element(code).toHaveValue('');
        await expect.element(error).not.toBeInTheDocument();
    });

    it.each([
        ['a lost network', 'lost' as const],
        ['an error of the server', apiRefusal(500, 'internal_error')]
    ])('does not call the code wrong after %s, and keeps it', async (_, answer) => {
        await open();
        answerRequests(answer, accepted());

        await code.fill('a-code');
        await logIn.click();
        await expect.element(error).toHaveTextContent('An error occurred during login');
        await expect.element(code).toHaveValue('a-code');
        await logIn.click();

        await expect.element(dialog).not.toBeInTheDocument();
        expect(auth.isAuthenticated).toBe(true);
    });

    // BUG-37
    it.fails('does not call the code wrong when Cellar is opened at another address', async () => {
        await open();
        answerRequests(apiRefusal(403, 'cross_site_request'));

        await code.fill('a-code');
        await logIn.click();

        await expect.element(error).toBeVisible();
        expect(error.element().textContent).toMatch(/came from another site/);
        await expect.element(code).toHaveValue('a-code');
    });
});
