import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { show } from '../../../test/browser/render.svelte';
import { page as appPage } from '../../../test/browser/sveltekit.svelte';
import { navSections, settingsSection } from './navigation';
import TabBar from './TabBar.svelte';

/** Applies the styles of the installed app, which no option of the browser turns on. */
function styleAsInstalledApp(rules: CSSRuleList) {
    for (const rule of rules) {
        if (rule instanceof CSSMediaRule && rule.media.mediaText.includes('display-mode')) {
            rule.media.mediaText = 'all';
        }
        if (rule instanceof CSSGroupingRule || rule instanceof CSSStyleRule) {
            styleAsInstalledApp(rule.cssRules);
        }
    }
}

const more = page.getByRole('button', { name: 'More' });
const others = page.getByRole('navigation', { name: 'More' });
const logOut = others.getByRole('button', { name: 'Logout' });

async function showTabs(path: string, logout = () => {}) {
    appPage.url = new URL(path, location.href);
    const counts = { shortageCount: 2, wishCount: 0, outOfCellarCount: 0 };
    const sections = [
        ...navSections({ authenticated: true, ...counts }),
        settingsSection(true, logout)
    ];
    await show(TabBar, { sections });
}

beforeAll(() => {
    for (const sheet of document.styleSheets) styleAsInstalledApp(sheet.cssRules);
});
beforeEach(() => page.viewport(390, 844));

describe('TabBar', () => {
    it('marks the tab of the page, and counts the shortages on that of the purchases', async () => {
        await showTabs('/purchases/shortage');
        const tabs = page.getByRole('navigation', { name: 'Tabs' });

        const purchases = tabs.getByRole('link', { name: 'Purchases 2 wines in shortage' });

        await expect.element(purchases).toHaveAttribute('aria-current', 'page');
        await expect
            .element(tabs.getByRole('link', { name: 'Wines' }))
            .not.toHaveAttribute('aria-current');
    });

    it('opens the other pages above the tabs, and closes them with Escape or a tap beside', async () => {
        await showTabs('/wines');

        await more.click();
        await userEvent.keyboard('{Tab}');
        await expect.element(others.getByRole('link', { name: 'Producers' })).toHaveFocus();
        await userEvent.keyboard('{Escape}');
        await expect.element(others).not.toBeInTheDocument();
        await expect.element(more).toHaveFocus();
        await more.click();
        await page.getByRole('button', { name: 'Close' }).click({ position: { x: 10, y: 10 } });
        await expect.element(others).not.toBeInTheDocument();
    });

    it('logs out from the other pages, and closes them', async () => {
        const logout = vi.fn();
        await showTabs('/wines', logout);

        await more.click();
        await logOut.click();

        expect(logout).toHaveBeenCalledOnce();
        await expect.element(others).not.toBeInTheDocument();
    });
});
