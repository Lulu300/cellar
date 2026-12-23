import { describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { ADMIN_SETTINGS } from '#lib/shared/dependencies.js';
import type { McpTokenDTO } from '#lib/shared/dto.js';
import { removeShown, show, toast } from '../../../test/browser/render.svelte';
import { answerRequests, apiRefusal } from '../../../test/browser/requests';
import { navigation } from '../../../test/browser/sveltekit.svelte';
import McpTokenCard from './McpTokenCard.svelte';

const SECRET = 'made-up-token-for-this-test-a1B2';

const phone: McpTokenDTO = {
    id: 'phone',
    name: 'Claude on my phone',
    sample: 'x9Yz',
    write: false,
    createdAt: new Date(2026, 10, 3, 9, 30),
    lastUsedAt: null
};
const desktop: McpTokenDTO = {
    id: 'mcp-token',
    name: 'MCP token',
    sample: null,
    write: true,
    createdAt: new Date(2026, 9, 1, 8, 0),
    lastUsedAt: new Date(2026, 11, 20, 18, 5)
};
const newToken = { ...phone, id: 'new', name: 'Desktop', sample: 'a1B2' };
const createdAnswer = (token = newToken) =>
    Response.json({ ...token, token: SECRET }, { status: 201 });

/** The answer to the list asked after a failure, which tells that the server is there again. */
const listAnswer = () => Response.json([]);
const READ_LIST = { method: 'GET', url: '/api/admin/mcp-tokens', body: undefined };
const unsure = page.getByText(/may be out of date/);

const row = (name: string) => page.getByRole('listitem').filter({ hasText: name });
const button = (name: string) => page.getByRole('button', { name, exact: true });
const createButton = button('Create a token');
const createDialog = page.getByRole('dialog', { name: 'Create a token' });
const editDialog = page.getByRole('dialog', { name: 'Edit the token' });
const nameField = page.getByRole('textbox', { name: 'Token name' });
const allowChanges = page.getByRole('checkbox', { name: 'Allow changes' });
const submit = createDialog.getByRole('button', { name: 'Create a token' });
const save = editDialog.getByRole('button', { name: 'Save' });
const question = page.getByRole('dialog', { name: 'Confirm' });
const cancel = page.getByRole('button', { name: 'Cancel' });

/** Shows the card; `reloaded` is the list that the server gives once the page reads it again. */
async function showCard(tokens: McpTokenDTO[], reloaded?: McpTokenDTO[]) {
    const props = await show(McpTokenCard, { tokens });
    if (reloaded) {
        navigation.invalidate.mockImplementation(async () => {
            props.tokens = reloaded;
        });
    }
    return props;
}

describe('McpTokenCard, its list', () => {
    it('shows what each token is, what it may do and when it was used', async () => {
        await showCard([desktop, { ...phone, name: '<img src=x> phone' }]);

        await expect.element(row('MCP token')).toMatchTextContent(/Read and write/);
        await expect.element(row('MCP token')).toMatchTextContent(/Created Oct 1, 2026, 8:00/);
        await expect.element(row('MCP token')).toMatchTextContent(/Last used Dec 20, 2026, 6:05/);
        await expect.element(row('MCP token')).not.toMatchTextContent(/…/);
        await expect.element(row('<img src=x> phone')).toMatchTextContent(/Read only/);
        await expect.element(row('<img src=x> phone')).toMatchTextContent(/…x9Yz/);
        await expect.element(row('<img src=x> phone')).toMatchTextContent(/Never used/);
    });

    it('says that no assistant has access without a token', async () => {
        await showCard([]);
        await expect.element(page.getByText(/^No token/)).toBeVisible();
    });

    it('takes no more than 20 tokens, and says why', async () => {
        const tokens = Array.from({ length: 20 }, (_, i) => ({
            ...phone,
            id: `${i}`,
            name: `${i}`
        }));
        await showCard(tokens);

        await expect.element(createButton).toBeDisabled();
        await expect
            .element(createButton)
            .toHaveAccessibleDescription(/already 20 MCP tokens.*Revoke one first/);
    });
});

describe('McpTokenCard, a new token', () => {
    it('is read-only by default, and is shown this once, ready to copy', async () => {
        await showCard([phone], [phone, newToken]);
        const answer = Promise.withResolvers<Response>();
        const sent = answerRequests(answer.promise);

        await createButton.click();
        await expect.element(submit).toBeDisabled();
        await expect.element(submit).toHaveAccessibleDescription('Enter a name to save it.');
        await expect.element(allowChanges).not.toBeChecked();
        await nameField.fill('  Desktop ');
        await submit.click();
        await expect.element(submit).toBeDisabled();
        answer.resolve(createdAnswer());

        await expect.element(createDialog).not.toBeInTheDocument();
        await expect.element(page.getByText(SECRET)).toBeVisible();
        await expect.element(button('Copy')).toHaveFocus();
        await expect.element(button('Copy')).toHaveAccessibleDescription(/shown only this once/);
        await expect.element(row('Desktop')).toMatchTextContent(/…a1B2/);
        expect(sent).toEqual([
            {
                method: 'POST',
                url: '/api/admin/mcp-tokens',
                body: { name: 'Desktop', write: false }
            }
        ]);
        expect(navigation.invalidate).toHaveBeenCalledExactlyOnceWith(ADMIN_SETTINGS);

        // The next one starts from an empty form.
        await createButton.click();
        await expect.element(nameField).toHaveValue('');
    });

    it('may write when the owner allows it, and is created with Enter', async () => {
        await showCard([]);
        const sent = answerRequests(createdAnswer({ ...newToken, write: true }));

        await createButton.click();
        await allowChanges.click();
        await expect.element(createDialog).toMatchTextContent(/Read and write: besides reading/);
        await nameField.fill('Desktop');
        await userEvent.keyboard('{Enter}');

        await expect.element(page.getByText(SECRET)).toBeVisible();
        expect(sent[0].body).toEqual({ name: 'Desktop', write: true });
    });

    it('says why it was not created, and keeps the form for another try', async () => {
        await showCard([phone], [phone, newToken]);
        const sent = answerRequests(
            'lost',
            'lost',
            apiRefusal(500, 'internal_error'),
            'lost',
            // The first request had reached the server.
            apiRefusal(409, 'duplicate_name'),
            listAnswer()
        );
        const alert = createDialog.getByRole('alert');

        await createButton.click();
        await nameField.fill('Desktop');
        await allowChanges.click();
        await submit.click();
        await expect.element(alert).toMatchTextContent(/server could not be reached/);
        await expect.element(submit).toBeEnabled();
        await submit.click();
        await expect.element(alert).toMatchTextContent(/Something went wrong/);
        await expect.element(submit).toBeEnabled();
        expect(navigation.invalidate).not.toHaveBeenCalled();
        await submit.click();
        await expect.element(alert).toMatchTextContent('An item with this name already exists.');

        await expect.element(nameField).toHaveValue('Desktop');
        await expect.element(allowChanges).toBeChecked();
        expect(sent.map(({ method }) => method)).toEqual([
            'POST',
            'GET',
            'POST',
            'GET',
            'POST',
            'GET'
        ]);
        // The list then shows the token that the lost answer hid, to revoke it.
        await cancel.click();
        await expect.element(row('Desktop')).toBeVisible();
    });

    it('keeps the focus on the page when the last place was taken meanwhile', async () => {
        const tokens = Array.from({ length: 20 }, (_, i) => ({
            ...phone,
            id: `${i}`,
            name: `${i}`
        }));
        await showCard(tokens.slice(1), tokens);
        answerRequests(apiRefusal(409, 'too_many_mcp_tokens', { max: 20 }), listAnswer());

        await createButton.click();
        await nameField.fill('Desktop');
        await submit.click();
        await expect.element(createDialog.getByRole('alert')).toMatchTextContent(/already 20/);
        await expect.element(submit).toBeEnabled();
        await cancel.click();

        await expect.element(createButton).toBeDisabled();
        await expect.element(button('Edit the token 0')).toHaveFocus();
    });

    it('keeps the focus on the page when it takes the last place, its dialog closed', async () => {
        const tokens = Array.from({ length: 19 }, (_, i) => ({
            ...phone,
            id: `${i}`,
            name: `${i}`
        }));
        await showCard(tokens, [...tokens, newToken]);
        const answer = Promise.withResolvers<Response>();
        answerRequests(answer.promise);

        await createButton.click();
        await nameField.fill('Desktop');
        await submit.click();
        await cancel.click();
        await expect.element(createButton).toHaveFocus();
        answer.resolve(createdAnswer());

        await expect.element(createButton).toBeDisabled();
        await expect.element(button('Edit the token 0')).toHaveFocus();
    });

    it('hides its secret once a list without it comes, and not before', async () => {
        const props = await showCard([phone]);
        answerRequests(createdAnswer());
        await createButton.click();
        await nameField.fill('Desktop');
        await submit.click();
        await expect.element(page.getByText(SECRET)).toBeVisible();

        // A list asked before the creation.
        props.tokens = [{ ...phone, name: 'Tablet' }];
        await expect.element(row('Tablet')).toBeVisible();
        await expect.element(page.getByText(SECRET)).toBeVisible();
        props.tokens = [phone, newToken];
        await expect.element(row('Desktop')).toBeVisible();
        props.tokens = [phone];
        await expect.element(page.getByText(SECRET)).not.toBeInTheDocument();
    });

    it('is still shown when the dialog was closed before the answer', async () => {
        await showCard([]);
        const answer = Promise.withResolvers<Response>();
        answerRequests(answer.promise);

        await createButton.click();
        await nameField.fill('Desktop');
        await submit.click();
        await cancel.click();
        await expect.element(createDialog).not.toBeInTheDocument();
        answer.resolve(createdAnswer());

        await expect.element(page.getByText(SECRET)).toBeVisible();
        await expect.element(toast('MCP token created')).toBeVisible();
        await expect.element(createButton).toHaveFocus();
    });

    it('tells a refusal that comes once the dialog is closed', async () => {
        await showCard([]);
        const answer = Promise.withResolvers<Response>();
        answerRequests(answer.promise);

        await createButton.click();
        await nameField.fill('Desktop');
        await submit.click();
        await cancel.click();
        answerRequests(listAnswer());
        answer.resolve(apiRefusal(500, 'internal_error'));

        await expect.element(toast(/Create a token: Something went wrong/)).toBeVisible();
    });

    it('is copied, or selected where the browser has no clipboard', async () => {
        await showCard([]);
        answerRequests(createdAnswer());
        const write = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValueOnce();

        await createButton.click();
        await nameField.fill('Desktop');
        await submit.click();
        await button('Copy').click();
        await expect.element(toast('Copied')).toBeVisible();
        expect(write).toHaveBeenCalledExactlyOnceWith(SECRET);

        write.mockRejectedValueOnce(new Error('Not allowed'));
        await button('Copy').click();
        await expect.element(toast(/The token is selected/)).toBeVisible();
        expect(getSelection()?.toString().trim()).toBe(SECRET);
    });

    it('says that it cannot be shown once the page is left', async () => {
        await showCard([]);
        const answer = Promise.withResolvers<Response>();
        answerRequests(answer.promise);
        await createButton.click();
        await nameField.fill('Desktop');
        await submit.click();

        await removeShown();
        answer.resolve(createdAnswer());
        await show(McpTokenCard, { tokens: [] });

        await expect.element(toast(/“Desktop” was created after you left the page/)).toBeVisible();
        await expect.element(page.getByText(SECRET)).not.toBeInTheDocument();
    });
});

describe('McpTokenCard, an edited token', () => {
    it('changes its rights, which show once the server has saved them', async () => {
        const answer = Promise.withResolvers<Response>();
        await showCard([phone, desktop], [{ ...phone, write: true }, desktop]);
        const sent = answerRequests(answer.promise);

        await button('Edit the token Claude on my phone').click();
        await expect.element(nameField).toHaveValue('Claude on my phone');
        await allowChanges.click();
        await save.click();
        await expect.element(save).toBeDisabled();
        await expect.element(row('Claude on my phone')).toMatchTextContent(/Read only/);
        answer.resolve(Response.json({ ...phone, write: true }));

        await expect.element(toast('MCP token updated')).toBeVisible();
        await expect.element(editDialog).not.toBeInTheDocument();
        await expect.element(row('Claude on my phone')).toMatchTextContent(/Read and write/);
        await expect.element(button('Edit the token Claude on my phone')).toHaveFocus();
        expect(sent).toEqual([
            { method: 'PATCH', url: '/api/admin/mcp-tokens/phone', body: { write: true } }
        ]);
        expect(navigation.invalidate).toHaveBeenCalledExactlyOnceWith(ADMIN_SETTINGS);
    });

    it('shows the right that the server has, after any number of failures', async () => {
        await showCard([phone], [phone]);
        const sent = answerRequests(
            'lost',
            listAnswer(),
            apiRefusal(500, 'internal_error'),
            listAnswer()
        );

        // The former option showed "read and write" after these: ticked, then unticked.
        await button('Edit the token Claude on my phone').click();
        await allowChanges.click();
        await save.click();
        await expect
            .element(editDialog.getByRole('alert'))
            .toMatchTextContent(/server could not be reached/);
        await expect.element(save).toBeEnabled();
        await expect.element(allowChanges).toBeChecked();
        await allowChanges.click();
        await save.click();
        await expect
            .element(editDialog.getByRole('alert'))
            .toMatchTextContent(/Something went wrong/);
        await expect.element(save).toBeEnabled();
        await cancel.click();

        await expect.element(row('Claude on my phone')).toMatchTextContent(/Read only/);
        await expect.element(unsure).not.toBeInTheDocument();
        await button('Edit the token Claude on my phone').click();
        await expect.element(allowChanges).not.toBeChecked();
        await expect.element(editDialog.getByRole('alert')).not.toBeInTheDocument();
        expect(sent).toHaveLength(4);
    });

    it('takes back a right whose lost answer hid that it was saved', async () => {
        const props = await showCard([phone], [{ ...phone, write: true }]);
        const sent = answerRequests('lost', listAnswer(), Response.json(phone));

        await button('Edit the token Claude on my phone').click();
        await allowChanges.click();
        await save.click();
        await expect.element(save).toBeEnabled();
        expect(props.tokens[0].write).toBe(true);
        await allowChanges.click();
        await expect.element(allowChanges).not.toBeChecked();
        await save.click();

        await expect.element(toast('MCP token updated')).toBeVisible();
        const url = '/api/admin/mcp-tokens/phone';
        expect(sent).toEqual([
            { method: 'PATCH', url, body: { write: true } },
            READ_LIST,
            { method: 'PATCH', url, body: { write: false } }
        ]);
    });

    it('counts an answer that cannot be read as a doubt', async () => {
        await showCard([phone], [{ ...phone, write: true }]);
        answerRequests(new Response('{"id":"pho', { status: 200 }), listAnswer());

        await button('Edit the token Claude on my phone').click();
        await allowChanges.click();
        await save.click();
        await expect.element(save).toBeEnabled();
        await cancel.click();

        await expect.element(row('Claude on my phone')).toMatchTextContent(/Read and write/);
    });

    it('keeps the choice of the owner after two lost answers', async () => {
        await showCard([phone], [{ ...phone, write: true }]);
        const sent = answerRequests(
            'lost',
            listAnswer(),
            'lost',
            listAnswer(),
            Response.json(phone)
        );

        await button('Edit the token Claude on my phone').click();
        await allowChanges.click();
        await save.click();
        await expect.element(save).toBeEnabled();
        await allowChanges.click();
        await save.click();
        await expect.element(save).toBeEnabled();
        await expect.element(allowChanges).not.toBeChecked();
        await save.click();

        await expect.element(toast('MCP token updated')).toBeVisible();
        expect(sent.filter(({ method }) => method === 'PATCH').map(({ body }) => body)).toEqual([
            { write: true },
            { write: false },
            { write: false }
        ]);
    });

    it('shows a right saved late in the form opened since, whose name was changed', async () => {
        await showCard([phone], [{ ...phone, write: true }]);
        const answer = Promise.withResolvers<Response>();
        answerRequests(answer.promise);
        const edit = button('Edit the token Claude on my phone');

        await edit.click();
        await allowChanges.click();
        await save.click();
        await cancel.click();
        await edit.click();
        await expect.element(allowChanges).not.toBeChecked();
        await nameField.fill('Tablet');
        answer.resolve(Response.json({ ...phone, write: true }));

        await expect.element(allowChanges).toBeChecked();
        await expect.element(nameField).toHaveValue('Tablet');
    });

    it('still says its doubt when an older list comes', async () => {
        await showCard([phone, desktop]);
        const older = Promise.withResolvers<void>();
        navigation.invalidate.mockImplementationOnce(() => older.promise);
        const change = Promise.withResolvers<Response>();
        answerRequests(change.promise, new Response(null, { status: 204 }), 'lost');

        await button('Edit the token Claude on my phone').click();
        await allowChanges.click();
        await save.click();
        await cancel.click();
        await button('Revoke the token MCP token').click();
        await question.getByRole('button', { name: 'Revoke the token' }).click();
        await expect.poll(() => navigation.invalidate.mock.calls.length).toBe(1);
        change.reject(new TypeError('Failed to fetch'));
        await expect.element(unsure).toBeVisible();
        older.resolve();

        await expect.element(button('Revoke the token MCP token')).toBeEnabled();
        await expect.element(unsure).toBeVisible();
    });

    it('sends every field while the list may be out of date', async () => {
        await showCard([phone], [{ ...phone }]);
        const sent = answerRequests('lost', 'lost', Response.json(phone));
        const edit = button('Edit the token Claude on my phone');

        await edit.click();
        await allowChanges.click();
        await save.click();
        await expect.element(save).toBeEnabled();
        await cancel.click();
        await expect.element(unsure).toBeVisible();
        await expect.element(edit).toHaveFocus();
        // Still said to be read-only, which the lost request may have changed.
        await edit.click();
        await expect.element(allowChanges).not.toBeChecked();
        await save.click();

        await expect.element(toast('MCP token updated')).toBeVisible();
        expect(sent[2].body).toEqual({ name: phone.name, write: false });
        await expect.element(unsure).not.toBeInTheDocument();
    });

    it('says that the list may be out of date while the network is lost', async () => {
        await showCard([phone], [{ ...phone, write: true }]);
        answerRequests('lost', 'lost', 'lost', listAnswer());
        const again = button('Read the list again');

        await button('Edit the token Claude on my phone').click();
        await allowChanges.click();
        await save.click();
        await expect.element(save).toBeEnabled();
        await cancel.click();
        await expect.element(unsure).toBeVisible();
        expect(navigation.invalidate).not.toHaveBeenCalled();
        await again.click();
        await expect.element(toast(/server could not be reached/)).toBeVisible();
        await expect.element(unsure).toBeVisible();
        await expect.element(unsure).toHaveAttribute('role', 'status');
        await again.click();

        await expect.element(unsure).not.toBeInTheDocument();
        await expect.element(row('Claude on my phone')).toMatchTextContent(/Read and write/);
        await expect.element(createButton).toHaveFocus();
    });

    it('sends the new name alone, not a right that another page has removed since', async () => {
        const props = await showCard([desktop]);
        const sent = answerRequests(Response.json({ ...desktop, name: 'Script', write: false }));

        await button('Edit the token MCP token').click();
        await nameField.fill('Script');
        props.tokens = [{ ...desktop, write: false }];
        await save.click();

        await expect.element(toast('MCP token updated')).toBeVisible();
        expect(sent[0].body).toEqual({ name: 'Script' });
    });

    it('says why the name was refused, then takes another one', async () => {
        const props = await showCard([phone, desktop]);
        const sent = answerRequests(
            apiRefusal(409, 'duplicate_name'),
            listAnswer(),
            Response.json({ ...phone, name: 'Tablet' })
        );

        await button('Edit the token Claude on my phone').click();
        await nameField.fill('MCP token');
        await save.click();
        await expect
            .element(editDialog.getByRole('alert'))
            .toMatchTextContent('An item with this name already exists.');
        await expect.element(save).toBeEnabled();
        navigation.invalidate.mockImplementation(async () => {
            props.tokens = [{ ...phone, name: 'Tablet' }, desktop];
        });
        await nameField.fill('Tablet');
        await save.click();

        await expect.element(editDialog).not.toBeInTheDocument();
        await expect.element(row('Tablet')).toBeVisible();
        expect(sent.map(({ body }) => body)).toEqual([
            { name: 'MCP token' },
            undefined,
            { name: 'Tablet' }
        ]);
    });

    it('reads the list again when the token was revoked elsewhere', async () => {
        await showCard([phone, desktop], [desktop]);
        answerRequests(apiRefusal(404, 'not_found'), listAnswer());

        await button('Edit the token Claude on my phone').click();
        await allowChanges.click();
        await save.click();

        await expect
            .element(editDialog.getByRole('alert'))
            .toMatchTextContent(/This item no longer exists/);
        await expect.element(save).toBeEnabled();
        await cancel.click();
        await expect.element(row('Claude on my phone')).not.toBeInTheDocument();
        await expect.element(createButton).toHaveFocus();
    });
});

describe('McpTokenCard, a revoked token', () => {
    const revoke = button('Revoke the token Claude on my phone');
    const confirm = question.getByRole('button', { name: 'Revoke the token' });

    it('goes once confirmed, and leaves the others', async () => {
        await showCard([phone, desktop], [desktop]);
        const sent = answerRequests(new Response(null, { status: 204 }));

        await revoke.click();
        await expect.element(question).toMatchTextContent(/“Claude on my phone”/);
        await cancel.click();
        await expect.element(question).not.toBeInTheDocument();
        expect(sent).toEqual([]);
        await revoke.click();
        await confirm.click();

        await expect.element(toast('MCP token revoked')).toBeVisible();
        await expect.element(row('Claude on my phone')).not.toBeInTheDocument();
        await expect.element(row('MCP token')).toBeVisible();
        await expect.element(createButton).toHaveFocus();
        expect(sent).toEqual([
            { method: 'DELETE', url: '/api/admin/mcp-tokens/phone', body: undefined }
        ]);
    });

    it.each([
        ['a refusal', apiRefusal(503, 'writes_held'), /A restore, an import or a wipe/],
        ['a lost network', 'lost' as const, /server could not be reached/]
    ])('stays after %s, and can be revoked again', async (_, answer, message) => {
        await showCard([phone], [phone]);
        answerRequests(answer, listAnswer());

        await revoke.click();
        await confirm.click();

        await expect.element(toast(message)).toBeVisible();
        await expect.element(revoke).toBeEnabled();
        await expect.element(row('Claude on my phone')).toBeVisible();
        await expect.element(revoke).toHaveFocus();
    });

    it('goes from the list when the lost answer hid that it was revoked', async () => {
        await showCard([phone, desktop], [desktop]);
        answerRequests('lost', listAnswer());

        await revoke.click();
        await confirm.click();

        await expect.element(row('Claude on my phone')).not.toBeInTheDocument();
        await expect.element(createButton).toHaveFocus();
    });

    it('goes from the list when it was revoked elsewhere already', async () => {
        await showCard([phone, desktop], [desktop]);
        answerRequests(apiRefusal(404, 'not_found'), listAnswer());

        await revoke.click();
        await confirm.click();

        await expect.element(toast(/no longer exists/)).toBeVisible();
        await expect.element(row('Claude on my phone')).not.toBeInTheDocument();
    });

    it.each([
        ['revoked here', [new Response(null, { status: 204 })]],
        ['revoked elsewhere already', [apiRefusal(404, 'not_found'), listAnswer()]]
    ])('is no longer shown whole when it was just created: %s', async (_, answers) => {
        const props = await showCard([], [newToken]);
        answerRequests(createdAnswer(), ...answers);
        await createButton.click();
        await nameField.fill('Desktop');
        await submit.click();
        await expect.element(page.getByText(SECRET)).toBeVisible();
        await expect.element(row('Desktop')).toBeVisible();
        navigation.invalidate.mockImplementation(async () => {
            props.tokens = [];
        });

        await button('Revoke the token Desktop').click();
        await confirm.click();

        await expect.element(page.getByText(SECRET)).not.toBeInTheDocument();
    });
});
