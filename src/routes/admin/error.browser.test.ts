import { expect, it } from 'vitest';
import { page } from 'vitest/browser';
import { show } from '../../test/browser/render.svelte';
import { page as appPage } from '../../test/browser/sveltekit.svelte';
import AdminError from './+error.svelte';

it.each([
    [404, /This page does not exist/],
    [500, /Something went wrong/]
])('says what a %i means, under the heading of the admin', async (status, meaning) => {
    appPage.status = status;

    await show(AdminError, {});

    await expect.element(page.getByRole('heading', { level: 2 })).toHaveTextContent(String(status));
    await expect.element(page.getByText(meaning)).toBeVisible();
});
