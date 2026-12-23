import { expect, it } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { show } from '../../../test/browser/render.svelte';
import { navigation } from '../../../test/browser/sveltekit.svelte';
import BackButton from './BackButton.svelte';
import { confirm } from './confirm.svelte';

const question = page.getByRole('dialog', { name: 'Confirm' });

/** Asks a question in the dialog that `show` puts around every component. */
async function ask() {
    await show(BackButton, {});
    const answer = confirm({ message: 'Delete the wine?' });
    await expect.element(question).toMatchTextContent('Delete the wine?');
    return { answer };
}

it('confirms only with its button: Escape and leaving the page cancel', async () => {
    const escaped = await ask();
    await userEvent.keyboard('{Escape}');
    expect(await escaped.answer).toBe(false);

    const left = await ask();
    for (const [leave] of navigation.beforeNavigate.mock.calls) leave();
    expect(await left.answer).toBe(false);
    await expect.element(question).not.toBeInTheDocument();

    const confirmed = await ask();
    await question.getByRole('button', { name: 'Delete' }).click();
    expect(await confirmed.answer).toBe(true);
});
