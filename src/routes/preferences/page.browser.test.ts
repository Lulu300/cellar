import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { overwriteSetLocale, setLocale } from '#lib/paraglide/runtime.js';
import { preferences } from '#lib/stores/preferences.svelte.js';
import { show } from '../../test/browser/render.svelte';
import Preferences from './+page.svelte';

// In place of the one that reloads the page
const changeLocale = vi.fn();
const reloadInLocale = setLocale;

const choice = (group: string, name: string) =>
    page.getByRole('radiogroup', { name: group }).getByRole('radio', { name });

beforeEach(async () => {
    overwriteSetLocale(changeLocale);
    await show(Preferences, {});
});
afterAll(() => overwriteSetLocale(reloadInLocale));

describe('the preferences', () => {
    it.each([
        ['Theme mode', 'Dark', 'themeMode', 'dark'],
        ['Color scheme', 'Green', 'theme', 'green'],
        ['Page width', 'Full width', 'pageWidth', 'full'],
        ['Full-width cellar map', 'No', 'cellarMapFullWidth', false],
        ['Show wine images by default', 'Hide', 'showImages', false],
        ['Default wine list view', 'List', 'wineListView', 'list'],
        ['Default storage view', 'Grid', 'storageViewMode', 'grid'],
        ['Default table layout', 'Rows', 'containersAsColumns', false],
        ['Marker horizon', 'By next year', 'drinkingHorizon', 'next_year'],
        ['Marker on the storage page', 'Show', 'showDrinkingMarker', true]
    ] as const)('keeps the choice of %s', async (group, name, preference, value) => {
        const button = choice(group, name);
        await expect.element(button).not.toBeChecked();

        await button.click();

        await expect.element(button).toBeChecked();
        expect(preferences[preference]).toBe(value);
        expect(Object.values(localStorage)).toEqual([String(value)]);
    });

    it('chooses with the arrows, except the language, which reloads the page', async () => {
        choice('Theme mode', 'Auto').element().focus();
        await userEvent.keyboard('{ArrowLeft}');
        await expect.element(choice('Theme mode', 'Dark')).toHaveFocus();
        await expect.element(choice('Theme mode', 'Dark')).toBeChecked();

        choice('Color scheme', 'Blue').element().focus();
        await userEvent.keyboard('{ArrowRight}');
        await expect.element(choice('Color scheme', 'Green')).toBeChecked();

        choice('Language', 'English').element().focus();
        await userEvent.keyboard('{ArrowRight}');
        await expect.element(choice('Language', 'Français')).toHaveFocus();
        expect(changeLocale).not.toHaveBeenCalled();
        await userEvent.keyboard('{Enter}');
        expect(changeLocale).toHaveBeenCalledExactlyOnceWith('fr');
    });

    it('says which mode the system has, while the theme follows it', async () => {
        const following = page.getByText('Currently following system: Light');
        await expect.element(following).toBeVisible();

        await choice('Theme mode', 'Light').click();

        await expect.element(following).not.toBeInTheDocument();
    });
});
