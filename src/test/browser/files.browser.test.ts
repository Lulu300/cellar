import { afterEach, expect, it } from 'vitest';
import { page } from 'vitest/browser';
import { chooseFiles } from './files';

afterEach(() => document.querySelector('main')?.remove());

/** A button that opens the chooser of a hidden field, as the forms of the app do. */
function showButton(onclick: (input: HTMLInputElement) => void) {
    const main = document.createElement('main');
    main.innerHTML = '<input type="file" multiple hidden /><button>Import</button>';
    document.body.append(main);
    const input = main.querySelector('input')!;
    main.querySelector('button')!.onclick = () => onclick(input);
    return input;
}

it('gives the files to the field whose chooser the button opens', async () => {
    const input = showButton((field) => field.click());
    let changes = 0;
    input.onchange = () => changes++;

    await chooseFiles(
        page.getByRole('button', { name: 'Import' }),
        new File(['a'], 'a.csv', { type: 'text/csv' }),
        new File(['b'], 'b.csv', { type: 'text/csv' })
    );

    expect([...input.files!].map(({ name }) => name)).toEqual(['a.csv', 'b.csv']);
    expect(changes).toBe(1);
});

it('fails when the button opens no chooser', async () => {
    showButton(() => {});

    await expect(chooseFiles(page.getByRole('button', { name: 'Import' }))).rejects.toThrow(
        'opened no file chooser'
    );
});
