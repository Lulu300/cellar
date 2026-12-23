import { AxeBuilder } from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

/** The phone width: the size of the journeys that shrink the window. */
const PHONE = { width: 390, height: 844 };

/** The default rules of axe. A constant because its type lacks `checks`, which axe.run reads. */
const AXE_OPTIONS = {
    resultTypes: ['violations' as const],
    checks: {
        // The default of the "region" rule (all content in a landmark), plus the lists and menus of
        // the fields and buttons. They open at the end of the body, to show over the dialogs, and a
        // screen reader reaches them from their field or button, not through the landmarks.
        region: {
            options: {
                regionMatcher:
                    'dialog, [role=dialog], [role=alertdialog], svg, [role=listbox], [role=menu]'
            }
        }
    }
};

/**
 * Brings the page to the look a user ends up with. During a fade, axe reads the colours of that
 * moment: too pale, or still those of the other theme. Finishing the animations rather than waiting
 * for them keeps the scans short. Endless ones, such as a spinner, go on.
 */
async function settle(page: Page) {
    await page.evaluate(async () => {
        const nextFrame = () => new Promise((resolve) => requestAnimationFrame(resolve));
        // A new width reaches the components that measure themselves one frame later.
        await nextFrame();
        await nextFrame();
        const running = () =>
            document
                .getAnimations()
                .filter(
                    ({ playState, effect }) =>
                        playState === 'running' &&
                        Number.isFinite(effect?.getComputedTiming().endTime)
                );
        // The end of one can start another, or remove its element, on the next frame.
        for (let left = running(); left.length > 0; left = running()) {
            for (const animation of left) animation.finish();
            await nextFrame();
        }
    });
}

/** What axe finds with its default rules, as short lines for the report of a failure. */
async function violations(page: Page): Promise<string[]> {
    await settle(page);
    const found = await new AxeBuilder({ page })
        // The other mode opens a blank tab per scan to merge the results of frames from other
        // origins, for twice the time. The app has no frame.
        .setLegacyMode()
        .options(AXE_OPTIONS)
        .analyze();
    return found.violations.flatMap(({ id, help, nodes }) =>
        nodes.map(
            ({ target, failureSummary }) =>
                `${id} (${help}): ${target.join(' ')}\n${failureSummary}`
        )
    );
}

/**
 * Checks the accessibility of what the page shows, with axe, in both modes of the default theme and
 * at both widths, then puts the window back. Call it once the content is there. `phone: false` keeps
 * the width, for what closes with a resize.
 *
 * It fails on what axe is sure of. Not on the contrast of a text of one character, of a text under
 * another element, such as a dialog, or of one hidden from screen readers, such as the numbers drawn
 * on a case: axe does not decide on those.
 */
export async function expectAccessible(page: Page, { phone = true } = {}) {
    await test.step(
        'check the accessibility',
        async () => {
            const viewport = page.viewportSize()!;
            const alsoPhone = phone && viewport.width !== PHONE.width;
            for (const size of alsoPhone ? [viewport, PHONE] : [viewport]) {
                await page.setViewportSize(size);
                for (const colorScheme of ['light', 'dark'] as const) {
                    await page.emulateMedia({ colorScheme });
                    const html = expect(page.locator('html'));
                    await (colorScheme === 'dark' ? html : html.not).toHaveClass(/\bdark\b/);
                    let found = await violations(page);
                    // A message that leaves during the scan fades: a real violation is still there.
                    if (found.length > 0) found = await violations(page);
                    expect(found, `${colorScheme} mode, ${size.width} px wide`).toEqual([]);
                }
            }
            await page.emulateMedia({ colorScheme: 'light' });
            await page.setViewportSize(viewport);
        },
        { box: true }
    );
}
