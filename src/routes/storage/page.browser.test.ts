import type { ComponentProps } from 'svelte';
import { describe, expect, it } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { show, toast } from '../../test/browser/render.svelte';
import { answerRequests } from '../../test/browser/requests';
import { navigation, page as appPage } from '../../test/browser/sveltekit.svelte';
import StoragePage from './+page.svelte';

type Data = ComponentProps<typeof StoragePage>['data'];
type Container = Data['containers'][number];

const button = (name: string) => page.getByRole('button', { name });
const container = (name: string, bottles = 0): Container => ({
    id: name,
    name,
    parentContainerId: null,
    createdAt: new Date(0),
    updatedAt: new Date(0),
    cases: [
        { id: `${name}-1`, name: `${name}-1`, containerId: name, capacity: 4, bottles, colors: [] }
    ]
});
/** 25 containers: a page shows 20 of them. */
const many = Array.from({ length: 25 }, (_, index) => container(`R${index + 1}`));

async function showPage(rows: Partial<Pick<Data, 'containers' | 'highlight' | 'drinking'>> = {}) {
    const data = {
        containers: [container('Rack', 1), container('Shelf', 2)],
        highlight: null,
        drinking: [],
        ...rows
    } as unknown as Data;
    return show(StoragePage, { data, params: {}, form: null } as ComponentProps<
        typeof StoragePage
    >);
}

describe('the storage page', () => {
    it('counts the places taken in the whole cellar', async () => {
        await showPage();

        await expect.element(page.getByText('3/8')).toBeVisible();
        await expect.element(page.getByText('Bottles (38% full)')).toBeVisible();
    });

    it('opens as the preferences say, and changes at a click', async () => {
        localStorage.setItem('wine-cellar-storage-view-mode', 'grid');
        localStorage.setItem('wine-cellar-containers-layout', 'false');
        localStorage.setItem('wine-cellar-drinking-marker', 'true');
        dispatchEvent(new StorageEvent('storage'));
        const late = { storageCaseId: 'Rack-1', drinkFrom: null, drinkBefore: '2000' };
        await showPage({ drinking: [{ ...late, optimum: null }] as Data['drinking'] });

        await expect.element(page.getByRole('table')).not.toBeInTheDocument();
        await expect.element(button('Rack-1: 1 of 4 bottles. To drink: 1 late')).toBeVisible();
        await button('Bottles to drink').click();
        await expect.element(button('Rack-1: 1 of 4 bottles')).toBeVisible();
        await button('Table').click();
        await expect.element(page.getByRole('table')).toBeVisible();
        await button('Containers as columns').click();

        await expect.element(button('Containers as rows')).toBeVisible();
    });

    it('opens on the page of the wine looked for, and stays where the user goes', async () => {
        const highlight = {
            id: 'clos',
            name: 'Clos',
            cases: [{ id: 'R23-1', name: 'R23-1' }]
        };
        appPage.url = new URL('/storage?wine=clos', location.href);
        const props = await showPage({ containers: many, highlight });

        await expect.element(page.getByText('Cases holding Clos: R23-1')).toBeVisible();
        const found = button('R23-1: 0 of 4 bottles, holds the wine shown');
        await expect.element(found).toBeVisible();
        await expect.element(page.getByText('Showing 21 to 25 of 25')).toBeVisible();
        await button('Previous').click();
        await expect.element(found).not.toBeInTheDocument();
        // A change made meanwhile loads the containers again.
        props.data = { ...props.data, containers: [...many], highlight: { ...highlight } };
        await expect.element(page.getByText('Showing 1 to 20 of 25')).toBeVisible();
        await button('Show all').click();

        const [target] = navigation.goto.mock.calls[0] as unknown as [string | URL];
        expect(new URL(target, location.href).search).toBe('');
    });

    it('opens the container clicked, or a new one', async () => {
        await showPage();
        const name = page.getByRole('textbox', { name: 'Container name' });

        await button('Edit the container Shelf').click();
        await expect.element(name).toHaveValue('Shelf');
        await name.fill('Other');
        await button('Cancel').click();
        await expect.element(name).not.toBeInTheDocument();
        await button('Edit the container Shelf').click();
        // What was cancelled is forgotten.
        await expect.element(name).toHaveValue('Shelf');
        await button('Cancel').click();
        await button('+ Add container').click();

        await expect
            .element(page.getByRole('dialog', { name: 'Add new storage container' }))
            .toBeVisible();
        await expect.element(name).toHaveValue('');
    });

    it('closes the bottles of a case that was deleted', async () => {
        const props = await showPage();
        answerRequests(Response.json([]), Response.json([]));
        const rack = page.getByRole('dialog', { name: 'Rack-1' });

        await button('Rack-1: 1 of 4 bottles').click();
        await expect.element(rack).toBeVisible();
        await userEvent.keyboard('{Escape}');
        await expect.element(rack).not.toBeInTheDocument();
        await button('Rack-1: 1 of 4 bottles').click();
        await expect.element(rack).toBeVisible();
        props.data = { ...props.data, containers: [container('Shelf', 2)] };

        await expect.element(rack).not.toBeInTheDocument();
    });

    it('lists every bottle in its dialog', async () => {
        await showPage();
        answerRequests(Response.json([]));

        await button('View all bottles').click();

        await expect.element(page.getByRole('dialog', { name: 'All bottles' })).toBeVisible();
    });

    it('asks a visitor to log in to add a container, and edits none', async () => {
        appPage.data = { ...appPage.data, authenticated: false };
        await showPage();

        await button('+ Add container').click();

        await expect.element(toast('Please log in to add containers')).toBeVisible();
        await expect.element(page.getByRole('dialog')).not.toBeInTheDocument();
        await expect.element(button('Edit the container Rack')).not.toBeInTheDocument();
    });

    it('says that the cellar has no container', async () => {
        await showPage({ containers: [] });

        await expect.element(page.getByText(/^No storage data found/)).toBeVisible();
        await expect.element(page.getByRole('table')).not.toBeInTheDocument();
    });
});
