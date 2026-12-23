import { userEvent, type Locator } from 'vitest/browser';

/** Clicks `button`, and gives `files` to the file chooser that it opens. */
export async function chooseFiles(button: Locator, ...files: File[]) {
    let input: HTMLInputElement | undefined;
    const onclick = (event: Event) => {
        if (!(event.target instanceof HTMLInputElement) || event.target.type !== 'file') return;
        // The files are given below, without the window of the browser.
        event.preventDefault();
        input = event.target;
    };
    addEventListener('click', onclick, { capture: true });
    try {
        await button.click();
        if (!input) throw new Error('The button opened no file chooser.');
        await userEvent.upload(input, files);
    } finally {
        removeEventListener('click', onclick, { capture: true });
    }
}
