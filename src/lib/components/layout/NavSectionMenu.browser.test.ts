import { Settings } from '@lucide/svelte';
import { describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { show } from '../../../test/browser/render.svelte';
import { navSections, settingsSection } from './navigation';
import NavSectionMenu from './NavSectionMenu.svelte';

const [cellar, purchases] = navSections({
    authenticated: true,
    shortageCount: 0,
    wishCount: 0,
    outOfCellarCount: 0
});

describe('NavSectionMenu', () => {
    it('opens while it has the focus, and stays closed after Escape until the focus comes back', async () => {
        await show(NavSectionMenu, { section: cellar });
        // For the focus to go to, rather than out of the page
        await show(NavSectionMenu, { section: purchases });
        const name = page.getByRole('link', { name: 'Cellar' });
        const next = page.getByRole('link', { name: 'Purchases' });
        const producers = page.getByRole('link', { name: 'Producers' });

        await userEvent.keyboard('{Tab}');
        await expect.element(name).toHaveFocus();
        await expect.element(producers).toBeVisible();
        await userEvent.keyboard('{Tab}{Escape}');
        await expect.element(producers).not.toBeInTheDocument();
        await expect.element(name).toHaveFocus();
        await expect.element(name).toHaveAttribute('aria-expanded', 'false');
        await userEvent.keyboard('{Tab}');
        await expect.element(next).toHaveFocus();
        await expect.element(producers).not.toBeInTheDocument();
        await userEvent.keyboard('{Shift>}{Tab}{/Shift}');
        await expect.element(producers).toBeVisible();
        (next.element() as HTMLElement).focus();

        await expect.element(producers).not.toBeInTheDocument();
    });

    it('logs out from the gear, and closes', async () => {
        const logout = vi.fn();
        await show(NavSectionMenu, { section: settingsSection(true, logout), icon: Settings });
        const gear = page.getByRole('button', { name: 'Settings' });
        const logOut = page.getByRole('button', { name: 'Logout' });

        await gear.click();
        await logOut.click();

        expect(logout).toHaveBeenCalledOnce();
        await expect.element(logOut).not.toBeInTheDocument();
    });

    it('opens the gear on a tap of a finger, and closes it on the next', async () => {
        await show(NavSectionMenu, { section: settingsSection(false, () => {}), icon: Settings });
        const gear = page.getByRole('button', { name: 'Settings' });
        const preferences = page.getByRole('link', { name: 'Preferences' });
        const tap = () => {
            const [target, touch] = [gear.element() as HTMLElement, { pointerType: 'touch' }];
            target.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, ...touch }));
            target.focus();
            target.dispatchEvent(new PointerEvent('click', { bubbles: true, ...touch }));
        };

        tap();
        await expect.element(preferences).toBeVisible();
        tap();
        await expect.element(preferences).not.toBeInTheDocument();
        tap();
        await expect.element(preferences).toBeVisible();
    });
});
