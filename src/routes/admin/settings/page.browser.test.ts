import type { ComponentProps } from 'svelte';
import { describe, expect, it } from 'vitest';
import { page } from 'vitest/browser';
import { show } from '../../../test/browser/render.svelte';
import { answerRequests } from '../../../test/browser/requests';
import { page as appPage } from '../../../test/browser/sveltekit.svelte';
import Settings from './+page.svelte';

async function showSettings() {
    const data = {
        ...appPage.data,
        settings: { sessionTimeoutHours: 12 },
        barcodeSettings: { autoGeneration: true, prefix: 'CAVE', startNumber: 5 },
        mcpTokens: []
    };
    await show(Settings, { data, params: {} } as unknown as ComponentProps<typeof Settings>);
}

const button = (name: string) => page.getByRole('button', { name });
const dialog = (name: string) => page.getByRole('dialog', { name });

describe('the settings of the admin', () => {
    it('shows the saved settings, and opens the dialogs of the session and of the access code', async () => {
        await showSettings();

        await expect.element(page.getByText('Sessions last 12 hours.')).toBeVisible();
        await button('Change session timeout').click();
        const hours = dialog('Session timeout').getByRole('spinbutton');
        await expect.element(hours).toHaveValue(12);
        await dialog('Session timeout').getByRole('button', { name: 'Cancel' }).click();

        await button('Change access code').click();
        await expect.element(dialog('Change access code')).toBeVisible();
    });

    it('says which barcode comes next when the start number saved was already given', async () => {
        await showSettings();
        answerRequests(
            Response.json({
                autoGeneration: true,
                prefix: 'CAVE',
                startNumber: 5,
                conflictInfo: {
                    hasConflict: true,
                    requestedStart: 5,
                    actualNext: 9,
                    nextBarcode: 'CAVE0000009'
                }
            })
        );

        await expect.element(page.getByText(/prefix CAVE, from number 5/)).toBeVisible();
        await button('Change barcode settings').click();
        await dialog('Barcode settings').getByRole('button', { name: 'Save' }).click();

        const next = dialog('Next barcode information');
        await expect.element(next).toMatchTextContent('CAVE0000009');
        await next.getByRole('button', { name: 'Close' }).last().click();
        await expect.element(next).not.toBeInTheDocument();
    });

    // BUG-66: the button crossed the edge of its card, in French on a page of three columns.
    it('keeps a long button inside its card', async () => {
        await showSettings();
        const change = button('Change barcode settings');
        await expect.element(change).toBeVisible();
        const element = change.element();
        element.append(' of every bottle of the cellar'.repeat(4));

        const content = element.parentElement!;
        const inner = content.clientWidth - 2 * parseFloat(getComputedStyle(content).paddingRight);
        expect(element.getBoundingClientRect().width).toBeLessThanOrEqual(inner + 0.5);
        expect(element.scrollWidth).toBeLessThanOrEqual(element.clientWidth);
    });
});
