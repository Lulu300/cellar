import { describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { show } from '../../../test/browser/render.svelte';
import { navigation, page as appPage } from '../../../test/browser/sveltekit.svelte';
import PageSizeSelect from './PageSizeSelect.svelte';
import Pagination from './Pagination.svelte';

const button = (name: string) => page.getByRole('button', { name });

describe('Pagination', () => {
    it('asks for the page before, after or chosen, and stops at both ends', async () => {
        const onPageChange = vi.fn();
        const props = await show(Pagination, { page: 2, perPage: 50, total: 120, onPageChange });

        await expect.element(page.getByText('Showing 51 to 100 of 120')).toBeVisible();
        await expect.element(button('2')).toHaveAttribute('aria-current', 'page');
        for (const name of ['Previous', 'Next', '3']) await button(name).click();
        expect(onPageChange.mock.calls).toEqual([[1], [3], [3]]);
        props.page = 1;
        await expect.element(button('Previous')).toBeDisabled();
        props.page = 3;

        await expect.element(button('Next')).toBeDisabled();
        await expect.element(page.getByText('Showing 101 to 120 of 120')).toBeVisible();
    });

    it('shows nothing while one page holds everything', async () => {
        await show(Pagination, { page: 1, perPage: 50, total: 50, onPageChange: vi.fn() });

        await expect.element(page.getByRole('navigation')).not.toBeInTheDocument();
    });
});

describe('PageSizeSelect', () => {
    it('shows the first page of the size chosen, and keeps the sort', async () => {
        appPage.url = new URL('/admin/data/bottles?sort=vintage&page=3', location.href);
        await show(PageSizeSelect, { perPage: 50 });

        await page.getByRole('combobox', { name: 'Items per page:' }).click();
        await page.getByRole('option', { name: '100' }).click();

        const [target] = navigation.goto.mock.calls[0] as unknown as [string | URL];
        const { searchParams } = new URL(target, location.href);
        expect(Object.fromEntries(searchParams)).toEqual({ sort: 'vintage', perPage: '100' });
    });
});
