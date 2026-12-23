import type { ComponentProps } from 'svelte';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { page } from 'vitest/browser';
import { registerLoginDialog } from '#lib/components/layout/login-prompt.js';
import { CELLAR } from '#lib/shared/dependencies.js';
import { show, toast } from '../../../test/browser/render.svelte';
import { actionSuccess, answerRequests } from '../../../test/browser/requests';
import { navigation, page as appPage } from '../../../test/browser/sveltekit.svelte';
import DrinkSoonBanner from './DrinkSoonBanner.svelte';

type Summary = ComponentProps<typeof DrinkSoonBanner>['summary'];

const bottle = (id: string, name: string, rank: string, fields: object = {}) => ({
    id,
    definitionId: id,
    formatId: 'standard',
    originId: null,
    vintage: 2015,
    optimum: null,
    drinkFrom: null,
    drinkBefore: null,
    purchasePrice: null,
    purchaseDate: null,
    currentValue: null,
    currentValueDate: null,
    storageCaseId: null,
    storageCase: null,
    notes: null,
    barcode: null,
    availability: 'available',
    consumedDate: null,
    rank,
    definition: { id, name },
    ...fields
});
const summary = {
    total: 3,
    counts: [
        { rank: 'late', count: 2 },
        { rank: 'this_year', count: 1 }
    ],
    bottles: [
        bottle('clos', 'Clos', 'late', { drinkBefore: '2020', storageCase: { name: 'Rack1' } }),
        bottle('barolo', 'Barolo', 'late', { vintage: null, drinkBefore: '2021' }),
        bottle('rioja', 'Rioja', 'this_year')
    ]
} as unknown as Summary;

const unfold = page.getByRole('button', { name: 'Show the list' });
const region = (name: string) => page.getByRole('region', { name });

async function openMenu(name: string, item: string) {
    await unfold.click();
    await page.getByRole('button', { name: `Actions for ${name}` }).click();
    await page.getByRole('menuitem', { name: item }).click();
}

describe('DrinkSoonBanner', () => {
    it('unfolds the bottles under their rank, and folds again', async () => {
        await show(DrinkSoonBanner, { summary });
        await expect.element(region('Late')).not.toBeInTheDocument();

        await unfold.click();
        await expect.element(region('Late').getByRole('listitem')).toHaveLength(2);
        const clos = region('Late').getByRole('listitem').first();
        await expect
            .element(clos)
            .toMatchTextContent(/Clos\s+2015.*Rack1.*before the end of 2020/s);
        await expect.element(clos.getByRole('link')).toHaveAttribute('href', '/wines/clos');
        await expect.element(region('This year').getByRole('listitem')).toHaveLength(1);
        await page.getByRole('button', { name: 'Hide the list' }).click();

        await expect.element(region('Late')).not.toBeInTheDocument();
    });

    it('marks a bottle drunk from its menu, then reloads the cellar', async () => {
        await show(DrinkSoonBanner, { summary });
        const sent = answerRequests(Response.json({ bottles: [] }));

        await openMenu('Clos 2015', 'Mark as drunk');
        const dialog = page.getByRole('dialog', { name: 'Change the status of 1 bottle' });
        await expect.element(dialog.getByText('Clos 2015')).toBeVisible();
        await dialog.getByRole('button', { name: 'Confirm' }).click();

        await expect.element(toast('1 bottle updated')).toBeVisible();
        await expect.element(dialog).not.toBeInTheDocument();
        expect(sent[0].body).toMatchObject({
            ids: ['clos'],
            changes: { availability: 'consumed' }
        });
        expect(navigation.invalidate).toHaveBeenCalledExactlyOnceWith(CELLAR);
    });

    it('edits a bottle from its menu, then reloads the cellar', async () => {
        await show(DrinkSoonBanner, { summary });
        const sent = answerRequests(
            Response.json([]),
            Response.json([]),
            Response.json({}),
            Response.json([]),
            actionSuccess({ bottles: [] })
        );

        await openMenu('Barolo', 'Edit wine bottle');
        const dialog = page.getByRole('dialog', { name: 'Edit wine bottle' });
        await dialog.getByRole('textbox', { name: 'Vintage (year)' }).fill('2016');
        await dialog.getByRole('button', { name: 'Update bottle' }).click();

        await expect.element(dialog).not.toBeInTheDocument();
        expect(Object.fromEntries(sent.at(-1)?.body as URLSearchParams)).toEqual({
            id: 'barolo',
            vintage: '2016'
        });
        expect(navigation.invalidate).toHaveBeenCalledExactlyOnceWith(CELLAR);
    });

    it('asks a visitor to log in instead', async () => {
        const askToLogIn = vi.fn();
        onTestFinished(registerLoginDialog(askToLogIn));
        appPage.data = { ...appPage.data, authenticated: false };
        await show(DrinkSoonBanner, { summary });

        await openMenu('Clos 2015', 'Mark as drunk');

        await expect.poll(() => askToLogIn).toHaveBeenCalledOnce();
        await expect.element(page.getByRole('dialog')).not.toBeInTheDocument();
    });
});
