import { describe, expect, it } from 'vitest';
import { page } from 'vitest/browser';
import { ADMIN_SETTINGS } from '#lib/shared/dependencies.js';
import { show, toast } from '../../../test/browser/render.svelte';
import { answerRequests, apiRefusal } from '../../../test/browser/requests';
import { navigation } from '../../../test/browser/sveltekit.svelte';
import McpTokenCard from './McpTokenCard.svelte';

// Short on purpose: the card is to be rewritten for several named tokens (#56).

const TOKEN = 'made-up-token-for-this-test';
const token = page.getByText(TOKEN);
const revoke = page.getByRole('button', { name: 'Revoke the token' });
const question = page.getByRole('dialog', { name: 'Confirm' });
const allowChanges = page.getByRole('checkbox', { name: 'Allow changes' });

const showCard = (mcpToken: { hasToken: boolean; write: boolean }) =>
    show(McpTokenCard, { mcpToken });

describe('McpTokenCard', () => {
    it('creates a token after a lost network, and shows it only this once', async () => {
        await showCard({ hasToken: false, write: false });
        const generate = page.getByRole('button', { name: 'Generate token' });
        const sent = answerRequests('lost', Response.json({ token: TOKEN }));

        await generate.click();
        await expect.element(toast(/server could not be reached/)).toBeVisible();
        await expect.element(page.getByText(/^No token/)).toBeVisible();
        await generate.click();

        await expect.element(token).toBeVisible();
        await expect.element(page.getByText(/it is shown only this once/)).toBeVisible();
        const request = { method: 'POST', url: '/api/admin/mcp-token', body: undefined };
        expect(sent).toEqual([request, request]);
        expect(navigation.invalidate).toHaveBeenCalledExactlyOnceWith(ADMIN_SETTINGS);
    });

    it('revokes the token once confirmed, and tries again after a refusal', async () => {
        await showCard({ hasToken: true, write: false });
        const confirm = question.getByRole('button', { name: 'Revoke the token' });
        const sent = answerRequests(
            apiRefusal(500, 'internal_error'),
            new Response(null, { status: 204 })
        );

        await revoke.click();
        await question.getByRole('button', { name: 'Cancel' }).click();
        await expect.element(question).not.toBeInTheDocument();
        expect(sent).toEqual([]);
        await revoke.click();
        await confirm.click();
        await expect.element(toast(/Something went wrong/)).toBeVisible();
        expect(navigation.invalidate).not.toHaveBeenCalled();
        await revoke.click();
        await confirm.click();

        await expect.element(toast('MCP token revoked')).toBeVisible();
        const request = { method: 'DELETE', url: '/api/admin/mcp-token', body: undefined };
        expect(sent).toEqual([request, request]);
        expect(navigation.invalidate).toHaveBeenCalledExactlyOnceWith(ADMIN_SETTINGS);
    });

    it('saves the right to change things, and puts it back when the server refuses', async () => {
        await showCard({ hasToken: true, write: false });
        const sent = answerRequests(
            apiRefusal(500, 'internal_error'),
            Response.json({ hasToken: true, write: true })
        );

        await allowChanges.click();
        await expect.element(toast(/Something went wrong/)).toBeVisible();
        await expect.element(allowChanges).not.toBeChecked();
        await expect.element(page.getByText(/^Read only/)).toBeVisible();
        await allowChanges.click();

        await expect.element(toast('MCP access saved')).toBeVisible();
        await expect.element(allowChanges).toBeChecked();
        await expect.element(page.getByText(/^Read and write/)).toBeVisible();
        const request = { method: 'PUT', url: '/api/admin/mcp-token', body: { write: true } };
        expect(sent).toEqual([request, request]);
    });
});
