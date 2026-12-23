import { onMount } from 'svelte';
import { expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { show } from '../../../test/browser/render.svelte';
import { navigation } from '../../../test/browser/sveltekit.svelte';
import BackButton from './BackButton.svelte';

type Navigation = Parameters<Parameters<typeof navigation.afterNavigate>[0]>[0];

const at = (path: string) => ({ url: new URL(path, location.href) });

/** Clicks Back on a page reached by `reached`: says whether it went back in the history. */
async function goBack(...reached: { from: object | null; to: object; type: string }[]) {
    const back = vi.spyOn(history, 'back').mockReturnValue();
    navigation.afterNavigate.mockImplementation((callback) =>
        onMount(() => reached.forEach((one) => callback(one as unknown as Navigation)))
    );
    await show(BackButton, {});
    await page.getByRole('button', { name: '← Back' }).click();
    return back.mock.calls.length > 0;
}

it('goes back to the page of Cellar that led here', async () => {
    const wentBack = await goBack({ type: 'link', from: at('/producers'), to: at('/wines/1') });

    expect(wentBack).toBe(true);
    expect(navigation.goto).not.toHaveBeenCalled();
});

const opened = { type: 'enter', from: null, to: at('/wines/1') };
const sorted = { type: 'goto', from: at('/wines/1'), to: at('/wines/1?sort=year') };
const wentBack = { type: 'popstate', from: at('/producers'), to: at('/wines/1') };

it.each([
    ['opened from elsewhere, even after a new sort of its table', [opened, sorted]],
    ["reached by the browser's Back", [wentBack]]
])('goes to the wines from a page %s', async (_, reached) => {
    expect(await goBack(...reached)).toBe(false);
    expect(navigation.goto).toHaveBeenCalledExactlyOnceWith('/wines');
});
