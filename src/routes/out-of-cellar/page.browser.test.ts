import type { ComponentProps } from 'svelte';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { page } from 'vitest/browser';
import { registerLoginDialog } from '#lib/components/layout/login-prompt.js';
import { CELLAR } from '#lib/shared/dependencies.js';
import { show, toast } from '../../test/browser/render.svelte';
import { answerRequests, apiRefusal } from '../../test/browser/requests';
import { navigation, page as appPage } from '../../test/browser/sveltekit.svelte';
import OutOfCellarPage from './+page.svelte';

type PageData = ComponentProps<typeof OutOfCellarPage>['data'];
type Bottle = PageData['bottles'][number];

const bottle = (id: string, name: string) =>
    ({
        id,
        availability: 'out_of_cellar',
        vintage: 2015,
        barcode: null,
        format: '75 cl',
        purchaseDate: null,
        consumedDate: null,
        purchasePrice: null,
        notes: null,
        origin: null,
        storageCase: null,
        definition: { id: `${id}-wine`, name, producer: null, color: 'Red', colorHex: '#7b1e2b' }
    }) as unknown as Bottle;
const [barolo, clos, rioja] = [
    bottle('barolo', 'Barolo du Test'),
    bottle('clos', 'Clos du Test'),
    bottle('rioja', 'Rioja du Test')
];

const row = (name: string) => page.getByRole('row').filter({ hasText: name });
const tick = (name: string) => row(name).getByRole('checkbox');
const selectAll = page.getByRole('checkbox', { name: 'Select all' });
const count = page.getByRole('status');
const change = page.getByRole('button', { name: 'Change availability' });
const dialog = page.getByRole('dialog', { name: /^Change the status of/ });

const pageData = (...bottles: Bottle[]) =>
    ({
        ...appPage.data,
        bottles,
        total: 40,
        page: 1,
        perPage: 25,
        sort: 'purchaseDate',
        direction: 'desc',
        columns: ['definition', 'purchaseDate']
    }) as unknown as PageData;

function showPage(...bottles: Bottle[]) {
    appPage.url = new URL('/out-of-cellar?page=2&perPage=25', location.href);
    return show(OutOfCellarPage, { params: {}, data: pageData(...bottles), form: undefined });
}

/** The query that the page last went to. */
const lastQuery = () => {
    const [url] = (navigation.goto.mock.lastCall ?? []) as unknown[];
    return url instanceof URL ? url.search : undefined;
};

describe('the bottles out of the cellar', () => {
    it('change together when ticked on several pages, then leave the selection', async () => {
        const props = await showPage(barolo, clos);
        const sent = answerRequests(Response.json({ bottles: [] }));

        await tick('Barolo du Test').click();
        props.data = pageData(rioja);
        await tick('Rioja du Test').click();
        await expect.element(count).toMatchTextContent('2 bottles selected');
        await change.click();
        await expect
            .element(dialog.getByRole('list'))
            .toMatchTextContent(/Barolo du Test 2015.*Rioja du Test 2015/);
        await dialog.getByRole('button', { name: 'Confirm' }).click();

        await expect.element(toast('2 bottles updated')).toBeVisible();
        await expect.element(dialog).not.toBeInTheDocument();
        await expect.element(count).toMatchTextContent('0 bottles selected');
        expect(navigation.invalidate).toHaveBeenCalledExactlyOnceWith(CELLAR);
        expect(sent[0].body).toMatchObject({ ids: ['barolo', 'rioja'] });
    });

    it('leave the selection when deleted elsewhere, and the others can still change', async () => {
        await showPage(barolo, clos);
        const sent = answerRequests(
            apiRefusal(404, 'not_found', { ids: ['barolo'] }),
            Response.json({ bottles: [] })
        );

        await selectAll.click();
        await change.click();
        await dialog.getByRole('button', { name: 'Confirm' }).click();
        await expect.element(toast(/1 of these bottles no longer exists/)).toBeVisible();
        await expect.element(dialog.getByText('Clos du Test 2015')).toBeVisible();
        await expect.element(dialog).not.toMatchTextContent('Barolo du Test');
        expect(navigation.invalidate).toHaveBeenCalledExactlyOnceWith(CELLAR);
        await dialog.getByRole('button', { name: 'Cancel' }).click();
        await expect.element(count).toMatchTextContent('1 bottle selected');
        await change.click();
        await dialog.getByRole('button', { name: 'Confirm' }).click();

        await expect.element(dialog).not.toBeInTheDocument();
        expect(sent[1].body).toMatchObject({ ids: ['clos'] });
    });

    it('stay ticked when the change is refused, then cancelled', async () => {
        await showPage(barolo, clos);
        answerRequests('lost');

        await selectAll.click();
        await tick('Barolo du Test').click();
        await expect.element(count).toMatchTextContent('1 bottle selected');
        await change.click();
        await dialog.getByRole('button', { name: 'Confirm' }).click();
        await expect.element(toast(/server could not be reached/)).toBeVisible();
        await dialog.getByRole('button', { name: 'Cancel' }).click();

        await expect.element(dialog).not.toBeInTheDocument();
        await expect.element(tick('Clos du Test')).toBeChecked();
        expect(navigation.invalidate).not.toHaveBeenCalled();
    });

    it('are ticked and unticked together, those of the page only', async () => {
        const props = await showPage(barolo);
        await tick('Barolo du Test').click();
        props.data = pageData(clos, rioja);

        await selectAll.click();
        await expect.element(count).toMatchTextContent('3 bottles selected');
        await selectAll.click();
        await expect.element(count).toMatchTextContent('1 bottle selected');
        await page.getByRole('button', { name: 'Clear selection' }).click();

        await expect.element(count).toMatchTextContent('0 bottles selected');
        await expect.element(selectAll).toHaveFocus();
    });

    it('ask a visitor to log in before a change', async () => {
        const askToLogIn = vi.fn();
        onTestFinished(registerLoginDialog(askToLogIn));
        appPage.data = { ...appPage.data, authenticated: false };
        await showPage(barolo);

        await tick('Barolo du Test').click();
        await change.click();

        expect(askToLogIn).toHaveBeenCalledOnce();
        await expect.element(dialog).not.toBeInTheDocument();
        await expect.element(tick('Barolo du Test')).toBeChecked();
    });

    it('sort from the first page, and turn pages in the address', async () => {
        await showPage(barolo);

        await expect.element(page.getByText('40 bottles in all')).toBeVisible();
        await page.getByRole('button', { name: 'Purchase date' }).click();
        expect(lastQuery()).toBe('?perPage=25&sort=purchaseDate&dir=asc');
        await page.getByRole('button', { name: '2', exact: true }).click();

        expect(lastQuery()).toBe('?page=2&perPage=25');
    });
});
