import type { ComponentProps } from 'svelte';
import { describe, expect, it } from 'vitest';
import { page } from 'vitest/browser';
import { CELLAR } from '#lib/shared/dependencies.js';
import { show, toast } from '../../../test/browser/render.svelte';
import { actionSuccess, answerRequests, apiRefusal } from '../../../test/browser/requests';
import { navigation, page as appPage } from '../../../test/browser/sveltekit.svelte';
import ProducerPage from './+page.svelte';

type PageData = ComponentProps<typeof ProducerPage>['data'];
type Producer = PageData['producer'];

const nameOnly: Producer = {
    id: 'estate',
    name: 'Domaine du Test',
    countryId: null,
    countryName: null,
    regionId: null,
    regionName: null,
    website: null,
    contact: null,
    description: null,
    imageId: null,
    wineCount: 0,
    bottleCount: 0,
    consumedCount: 0,
    createdAt: new Date(0),
    updatedAt: new Date(0),
    wines: []
};
const wine: Producer['wines'][number] = {
    id: 'wine',
    name: 'Clos du Test',
    imageId: null,
    type: 'Still',
    color: 'Red',
    colorHex: '#7b1e2b',
    classification: null,
    appellationName: 'Chinon',
    regionName: 'Loire',
    countryName: 'France',
    bottleCount: 3,
    consumedCount: 1
};

const remove = page.getByRole('button', { name: 'Delete the producer' });
const edit = page.getByRole('button', { name: 'Edit the producer' });
const question = page.getByRole('dialog', { name: 'Confirm' });

const showProducer = (fields: Partial<Producer> = {}) =>
    show(ProducerPage, {
        params: { id: 'estate' },
        data: {
            ...appPage.data,
            producer: { ...nameOnly, ...fields },
            imageUrls: new Map([['photo', '/uploads/estate.jpg']])
        } as PageData,
        form: undefined
    });

describe('the deletion of a producer', () => {
    it('asks first, then deletes the producer and goes back to the list', async () => {
        await showProducer();
        const sent = answerRequests(new Response(null, { status: 204 }));

        await remove.click();
        await expect.element(question).toMatchTextContent('Delete the producer Domaine du Test?');
        expect(sent).toEqual([]);
        await question.getByRole('button', { name: 'Delete' }).click();

        await expect.element(toast('Producer deleted')).toBeVisible();
        expect(sent).toMatchObject([{ method: 'DELETE', url: '/api/producers/estate' }]);
        expect(navigation.invalidate).toHaveBeenCalledWith(CELLAR);
        await expect.poll(() => navigation.goto).toHaveBeenCalledWith('/producers');
    });

    // BUG-38: the page reloads its own data first, which shows a 404 for the producer just deleted.
    it.fails('BUG-38: leaves the page before anything reloads its data', async () => {
        await showProducer();
        answerRequests(new Response(null, { status: 204 }));
        const calls: string[] = [];
        navigation.goto.mockImplementation(async () => void calls.push('leave'));
        navigation.invalidate.mockImplementation(async () => void calls.push('reload'));
        navigation.invalidateAll.mockImplementation(async () => void calls.push('reload'));

        await remove.click();
        await question.getByRole('button', { name: 'Delete' }).click();

        await expect.poll(() => calls).toContain('leave');
        expect(calls[0]).toBe('leave');
    });

    it('deletes nothing when the question is declined', async () => {
        await showProducer();
        const sent = answerRequests();

        await remove.click();
        await question.getByRole('button', { name: 'Cancel' }).click();

        await expect.element(question).not.toBeInTheDocument();
        expect(sent).toEqual([]);
        expect(navigation.goto).not.toHaveBeenCalled();
    });

    it('stays on the page when the server refuses or cannot be reached, and deletes again', async () => {
        await showProducer();
        answerRequests(
            // A wine added meanwhile, in another tab
            apiRefusal(409, 'in_use', { usedBy: 'wine_definitions', count: 2 }),
            'lost',
            new Response(null, { status: 204 })
        );
        const confirmDeletion = async () => {
            await remove.click();
            await question.getByRole('button', { name: 'Delete' }).click();
        };
        // The message covers the buttons of the page.
        const closeMessage = (text: RegExp) =>
            toast(text).getByRole('button', { name: 'Close notification' }).click();

        await confirmDeletion();
        await closeMessage(/still used by 2 wines/);
        await confirmDeletion();
        await closeMessage(/server could not be reached/);
        expect(navigation.goto).not.toHaveBeenCalled();
        expect(navigation.invalidate).not.toHaveBeenCalled();
        await confirmDeletion();

        await expect.poll(() => navigation.goto).toHaveBeenCalledWith('/producers');
    });

    it('is not offered while wines use the producer, and says why', async () => {
        await showProducer({ wineCount: 1, wines: [wine] });

        await expect.element(remove).toBeDisabled();
        await expect.element(remove).toHaveAccessibleDescription(/^A wine uses it/);
    });
});

describe('the page of a producer', () => {
    it('saves its fields in the dialog, then reloads the page', async () => {
        await showProducer({ website: 'https://estate.example', imageId: 'photo' });
        const sent = answerRequests(actionSuccess({ producer: { ...nameOnly, name: 'Clos' } }));

        await edit.click();
        const dialog = page.getByRole('dialog', { name: 'Edit the producer' });
        await expect
            .element(dialog.getByRole('textbox', { name: 'Website' }))
            .toHaveValue('https://estate.example');
        await expect.element(dialog.getByRole('img')).toHaveAttribute('src', '/uploads/estate.jpg');
        await dialog.getByRole('button', { name: 'Save' }).click();

        await expect.element(toast('Producer saved')).toBeVisible();
        await expect.element(dialog).not.toBeInTheDocument();
        expect(sent).toMatchObject([{ url: '/producers?/updateProducer' }]);
        expect(navigation.invalidate).toHaveBeenCalledWith(CELLAR);
    });

    it('saves nothing when the dialog is cancelled', async () => {
        await showProducer();
        const sent = answerRequests();

        await edit.click();
        const dialog = page.getByRole('dialog', { name: 'Edit the producer' });
        await dialog.getByRole('button', { name: 'Cancel' }).click();

        await expect.element(dialog).not.toBeInTheDocument();
        expect(sent).toEqual([]);
    });

    it('shows what is known of the producer, and its wines', async () => {
        await showProducer({
            regionName: 'Piedmont',
            countryName: 'Italy',
            website: 'https://estate.example',
            contact: '1 Test Street',
            description: 'By the river',
            imageId: 'photo',
            wineCount: 1,
            bottleCount: 3,
            consumedCount: 1,
            wines: [{ ...wine, imageId: 'photo' }]
        });

        for (const text of ['Region: Piedmont, Italy', '1 Test Street', 'By the river']) {
            await expect.element(page.getByText(text)).toBeVisible();
        }
        await expect
            .element(page.getByText('1 wine · 3 bottles in the cellar · 1 drunk'))
            .toBeVisible();
        await expect
            .element(page.getByRole('link', { name: 'https://estate.example' }))
            .toHaveAttribute('href', 'https://estate.example/');
        await expect.element(page.getByRole('img', { name: 'Domaine du Test' })).toBeVisible();
        const row = page.getByRole('row').filter({ hasText: 'Clos du Test' });
        await expect
            .element(row.getByRole('link', { name: 'Clos du Test' }))
            .toHaveAttribute('href', '/wines/wine');
        await expect.element(row).toMatchTextContent(/Chinon/);
    });

    it('makes no link of a website that is not a web address', async () => {
        await showProducer({ website: 'javascript:alert(1)' });

        await expect.element(page.getByText(/javascript:alert/)).toBeVisible();
        await expect.element(page.getByRole('link')).toHaveLength(0);
    });

    it('invites to complete a producer that only has a name', async () => {
        await showProducer();

        await expect.element(page.getByText(/^Only its name so far/)).toBeVisible();
        await expect.element(page.getByText('No wine of this producer any more.')).toBeVisible();
    });

    it('offers no change without a session', async () => {
        appPage.data = { ...appPage.data, authenticated: false };
        await showProducer();

        await expect.element(page.getByRole('heading', { level: 1 })).toBeVisible();
        await expect.element(edit).not.toBeInTheDocument();
        await expect.element(remove).not.toBeInTheDocument();
        await expect.element(page.getByText(/^Only its name so far/)).not.toBeInTheDocument();
    });
});
