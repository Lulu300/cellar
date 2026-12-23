import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { show } from '../../../test/browser/render.svelte';
import SearchableSelect from './SearchableSelect.svelte';

type Option = { id: string; name: string };

const field = page.getByRole('combobox', { name: 'Search a producer' });
const list = page.getByRole('listbox', { name: 'Search a producer' });
const option = (name: string) => list.getByRole('option', { name });
const newName = page.getByRole('textbox', { name: 'Name of the new item' });
const add = page.getByRole('button', { name: 'Add' });
const cancel = page.getByRole('button', { name: 'Cancel' });
const notAdded = page.getByText('Not added');
const chooseMatch = page.getByText('Several results match. Choose one from the list to continue.');

const producers: Option[] = [
    { id: 'chateau', name: 'Château du Test' },
    { id: 'clos', name: 'Clos du Test' },
    { id: 'domaine', name: 'Domaine du Bois' }
];

const showSelect = (
    props: Partial<{
        options: Option[];
        value: string;
        isLoading: boolean;
        disabled: boolean;
        allowCreate: boolean;
        onCreate: (name: string) => Promise<Option>;
    }> = {}
) =>
    show(SearchableSelect, {
        options: producers,
        value: '',
        placeholder: 'Search a producer',
        valueField: 'id' as const,
        name: 'producerId',
        ...props
    });

/** A select that creates what it does not find, with the answers of `onCreate` to give. */
async function showCreating() {
    const onCreate = vi.fn<(name: string) => Promise<Option>>();
    const props = await showSelect({ allowCreate: true, onCreate });
    return { onCreate, props };
}

/** Has the next creation wait for `answer`, which adds its item to the options as a form does. */
function createLate(
    onCreate: Awaited<ReturnType<typeof showCreating>>['onCreate'],
    props: Awaited<ReturnType<typeof showCreating>>['props'],
    id = 'new'
) {
    const created = Promise.withResolvers<void>();
    onCreate.mockImplementationOnce(async (name) => {
        await created.promise;
        const item = { id, name };
        props.options = [...props.options!, item];
        return item;
    });
    const answer = async () => {
        created.resolve();
        // The time for the list to act on it
        await new Promise(requestAnimationFrame);
    };
    return { answer };
}

/** The option that a screen reader reads while the focus stays in the field. */
const activeOption = () =>
    document.getElementById(field.element().getAttribute('aria-activedescendant') ?? '')
        ?.textContent;

const expectActive = (name: string) => expect.poll(() => activeOption()?.trim()).toBe(name);

describe('the choice in a SearchableSelect', () => {
    it('finds a name whatever its accents and case, and gives its id to the form', async () => {
        const props = await showSelect();
        const heard = vi.fn();
        document.body.addEventListener('input', heard);
        onTestFinished(() => document.body.removeEventListener('input', heard));

        await field.click();
        await expect.element(field).toHaveAttribute('aria-expanded', 'true');
        await userEvent.keyboard('CHATEAU');
        await expect.poll(() => list.getByRole('option').all()).toHaveLength(1);
        heard.mockClear();
        await option('Château du Test').click();

        await expect.element(field).toHaveValue('Château du Test');
        await expect.element(list).not.toBeInTheDocument();
        expect(props.value).toBe('chateau');
        const hidden = document.querySelector<HTMLInputElement>('input[name="producerId"]')!;
        expect(hidden.value).toBe('chateau');
        // The form forgets the error of a field that changed
        await expect.poll(() => heard.mock.calls.map(([event]) => event.target)).toContain(hidden);
    });

    it('moves among the options with the arrows, Home and End, round the list', async () => {
        const props = await showSelect();

        await field.click();
        expect(activeOption()).toBeUndefined();
        await userEvent.keyboard('{ArrowUp}');
        await expectActive('Domaine du Bois');
        await userEvent.keyboard('{ArrowDown}');
        await expectActive('Château du Test');
        await expect.element(option('Château du Test')).toHaveAttribute('aria-selected', 'true');
        await userEvent.keyboard('{End}');
        await expectActive('Domaine du Bois');
        await userEvent.keyboard('{Home}{ArrowDown}');
        await expectActive('Clos du Test');
        await expect.element(field).toHaveFocus();
        await userEvent.keyboard('{Enter}');

        expect(props.value).toBe('clos');
        await expect.element(list).not.toBeInTheDocument();
        await userEvent.keyboard('{ArrowDown}');
        await expect.element(list).toBeVisible();
    });

    it('asks to choose when Enter could mean several names, and takes an exact one', async () => {
        const options = [...producers, { id: 'old', name: 'Clos du Test Vieux' }];
        const props = await showSelect({ options });

        await field.click();
        await userEvent.keyboard('test{Enter}');
        await expect.element(chooseMatch).toBeVisible();
        expect(props.value).toBe('');
        await field.fill('clos DU test');
        await expect.element(chooseMatch).not.toBeInTheDocument();
        await userEvent.keyboard('{Enter}');

        expect(props.value).toBe('clos');
        await expect.element(field).toHaveValue('Clos du Test');
    });

    it('closes the list alone on Escape, and forgets the text typed', async () => {
        await showSelect();
        const outside = vi.fn();
        window.addEventListener('keydown', outside);
        onTestFinished(() => window.removeEventListener('keydown', outside));

        await field.click();
        await userEvent.keyboard('clos');
        outside.mockClear();
        await userEvent.keyboard('{Escape}');
        await expect.element(list).not.toBeInTheDocument();
        await expect.element(field).toHaveValue('');
        // What would close the dialog that holds the field
        expect(outside).not.toHaveBeenCalled();
        await userEvent.keyboard('{Escape}');

        expect(outside).toHaveBeenCalledOnce();
    });

    it('forgets the choice once another text is typed, or from the list', async () => {
        const props = await showSelect({ value: 'clos' });
        await expect.element(field).toHaveValue('Clos du Test');

        await field.fill('Clos');
        expect(props.value).toBe('');
        await userEvent.tab();
        await expect.element(field).toHaveValue('');
        await expect.element(list).not.toBeInTheDocument();

        props.value = 'domaine';
        await expect.element(field).toHaveValue('Domaine du Bois');
        await field.click();
        await option('Clear selection').click();
        expect(props.value).toBe('');
        await expect.element(field).toHaveValue('');
    });

    it('shows the name of its value once the options have come', async () => {
        const props = await showSelect({ options: [], value: 'clos', isLoading: true });

        await expect.element(page.getByText('Loading…')).toBeVisible();
        await expect.element(field).not.toBeInTheDocument();
        props.options = producers;
        props.isLoading = false;

        await expect.element(field).toHaveValue('Clos du Test');
        expect(props.value).toBe('clos');
    });

    it('stays beside its field when the page scrolls, on the side that has room', async () => {
        await showSelect();
        const spacer = document.createElement('div');
        spacer.style.height = '3000px';
        document.body.append(spacer);
        const gap = () => {
            const [box, input] = [list, field].map((locator) =>
                locator.element().getBoundingClientRect()
            );
            return Math.round(box.top - input.bottom);
        };
        try {
            await field.click();
            // The border of the list and the space above it
            await expect.poll(gap).toBe(5);
            field.element().closest('div')!.style.marginTop = '690px';
            window.scrollTo(0, 5);
            await expect
                .poll(() => {
                    const [box, input] = [list, field].map((locator) =>
                        locator.element().getBoundingClientRect()
                    );
                    return Math.round(input.top - box.bottom);
                })
                .toBe(5);
        } finally {
            spacer.remove();
            window.scrollTo(0, 0);
        }
    });

    it('does not open while disabled', async () => {
        await showSelect({ disabled: true });

        await expect.element(field).toBeDisabled();
        await expect.element(list).not.toBeInTheDocument();
    });
});

describe('the creation of a name in a SearchableSelect', () => {
    it('creates the name searched for, without the spaces around it, and chooses it', async () => {
        const { onCreate, props } = await showCreating();
        onCreate.mockImplementation(async (name) => {
            const created = { id: 'new', name };
            props.options = [...producers, created];
            return created;
        });

        await field.click();
        await userEvent.keyboard('  Mas Neuf ');
        await option('+ Add “Mas Neuf” as a new item').click();

        await expect.element(field).toHaveValue('Mas Neuf');
        expect(onCreate).toHaveBeenCalledExactlyOnceWith('Mas Neuf');
        expect(props.value).toBe('new');
        await expect.element(list).not.toBeInTheDocument();
    });

    it('keeps the name searched for when it is refused, to try again with Enter', async () => {
        const { onCreate, props } = await showCreating();
        onCreate.mockRejectedValueOnce(new Error('refused'));
        onCreate.mockResolvedValueOnce({ id: 'new', name: 'Mas Neuf' });

        await field.click();
        await userEvent.keyboard('Mas Neuf{Enter}');
        await expect.poll(() => onCreate).toHaveBeenCalledOnce();
        await expect.element(field).toHaveValue('Mas Neuf');
        expect(props.value).toBe('');
        await userEvent.keyboard('{Enter}');

        await expect.poll(() => props.value).toBe('new');
    });

    // BUG-60: leaving the field forgot the name before the answer.
    it('keeps the name refused after the field was left, to send it again', async () => {
        const { onCreate, props } = await showCreating();
        const refused = Promise.withResolvers<Option>();
        onCreate.mockReturnValueOnce(refused.promise);
        onCreate.mockResolvedValueOnce({ id: 'new', name: 'Mas Neuf' });

        await field.click();
        await userEvent.keyboard('Mas Neuf{Enter}');
        await userEvent.tab();
        await expect.element(field).not.toHaveFocus();
        await expect.element(field).toHaveValue('Mas Neuf');
        refused.reject(new Error('refused'));
        await new Promise(requestAnimationFrame);
        await expect.element(field).toHaveValue('Mas Neuf');
        expect(props.value).toBe('');
        await field.click();
        await userEvent.tab();
        await expect.element(field).toHaveValue('Mas Neuf');
        await field.click();
        await userEvent.keyboard('{Enter}');

        await expect.poll(() => props.value).toBe('new');
        expect(onCreate.mock.calls).toEqual([['Mas Neuf'], ['Mas Neuf']]);
    });

    // BUG-65: the name looked chosen, and the form was saved without it.
    it('says that a refused name was not added, until it is', async () => {
        const { onCreate, props } = await showCreating();
        const refused = Promise.withResolvers<Option>();
        onCreate.mockReturnValueOnce(refused.promise);
        const { answer } = createLate(onCreate, props);
        const announced = () => notAdded.element().closest('[aria-live="polite"]');

        await field.click();
        await userEvent.keyboard('Mas Neuf{Enter}');
        await new Promise(requestAnimationFrame);
        expect(notAdded.query()).toBeNull();
        refused.reject(new Error('refused'));

        await expect.element(notAdded).toBeVisible();
        expect(announced()).not.toBeNull();
        await expect.element(field).toHaveAccessibleDescription('Not added');
        // The list would cover the message.
        await expect.element(list).not.toBeInTheDocument();
        (field.element() as HTMLElement).blur();
        (field.element() as HTMLElement).focus();
        await new Promise(requestAnimationFrame);
        expect(list.query()).toBeNull();
        await userEvent.keyboard('{Enter}');
        await expect.element(notAdded).not.toBeInTheDocument();
        await answer();

        await expect.element(field).toHaveValue('Mas Neuf');
        await expect.element(field).not.toHaveAccessibleDescription();
        expect(notAdded.query()).toBeNull();
    });

    it.each([
        ['another text is typed', () => field.fill('Mas')],
        ['the field is emptied', () => field.fill('')],
        ['Escape forgets the name', () => userEvent.keyboard('{Escape}')],
        [
            'another option is chosen',
            async () => {
                await field.fill('clos');
                await option('Clos du Test').click();
            }
        ]
    ])('no longer says that a name was not added once %s', async (_, act) => {
        const { onCreate } = await showCreating();
        onCreate.mockRejectedValueOnce(new Error('refused'));

        await field.click();
        await userEvent.keyboard('Mas Neuf{Enter}');
        await expect.element(notAdded).toBeVisible();
        await act();

        await expect.element(notAdded).not.toBeInTheDocument();
        await expect.element(field).not.toHaveAccessibleDescription();
    });

    it('forgets a refused name once another text is typed', async () => {
        const { onCreate } = await showCreating();
        onCreate.mockRejectedValueOnce(new Error('refused'));

        await field.click();
        await userEvent.keyboard('Mas Neuf{Enter}');
        await expect.poll(() => onCreate).toHaveBeenCalledOnce();
        await userEvent.keyboard('x');
        await userEvent.tab();

        await expect.element(field).toHaveValue('');
    });

    it('asks for the name of a new item in its own field, and goes back to the search', async () => {
        const { onCreate, props } = await showCreating();
        const created = Promise.withResolvers<Option>();
        onCreate.mockReturnValueOnce(created.promise);

        await field.click();
        await option('+ Add a new item…').click();
        await expect.element(newName).toHaveFocus();
        await expect.element(newName).toHaveAccessibleDescription('Enter a name to add the item.');
        await expect.element(add).toBeDisabled();
        await userEvent.keyboard('{Enter}');
        await newName.fill(' Mas Neuf ');
        await expect.element(newName).not.toHaveAccessibleDescription();
        await add.click();
        await expect.element(page.getByRole('button', { name: 'Adding…' })).toBeDisabled();
        created.resolve({ id: 'new', name: 'Mas Neuf' });

        await expect.element(field).toHaveFocus();
        await expect.element(field).toHaveValue('Mas Neuf');
        await expect.element(list).not.toBeInTheDocument();
        expect(onCreate).toHaveBeenCalledExactlyOnceWith('Mas Neuf');
        expect(props.value).toBe('new');
    });

    it('keeps the name of a new item that is refused, to correct it', async () => {
        const { onCreate, props } = await showCreating();
        onCreate.mockRejectedValueOnce(new Error('refused'));

        await field.click();
        await option('+ Add a new item…').click();
        await userEvent.keyboard('Mas Neuf{Enter}');

        await expect.poll(() => onCreate).toHaveBeenCalledOnce();
        await expect.element(newName).toHaveValue('Mas Neuf');
        await expect.element(newName).toHaveAccessibleDescription('Not added');
        await expect.element(add).toBeEnabled();
        expect(props.value).toBe('');
        await cancel.click();
        await expect.element(field).toBeVisible();
        await expect.element(notAdded).not.toBeInTheDocument();
    });

    it('chooses an item that has the new name already rather than create it twice', async () => {
        const { onCreate, props } = await showCreating();

        await field.click();
        await option('+ Add a new item…').click();
        await userEvent.keyboard('domaine du bois{Enter}');

        await expect.element(field).toHaveValue('Domaine du Bois');
        expect(props.value).toBe('domaine');
        expect(onCreate).not.toHaveBeenCalled();
    });

    it('asks which one when several items have the new name', async () => {
        const { onCreate, props } = await showCreating();
        props.options = [...producers, { id: 'other', name: 'Clos du Test' }];

        await field.click();
        await option('+ Add a new item…').click();
        await userEvent.keyboard('Clos du Test{Enter}');

        await expect.element(chooseMatch).toBeVisible();
        await expect.element(field).toHaveValue('Clos du Test');
        await option('Clos du Test').nth(1).click();
        expect(props.value).toBe('other');
        expect(onCreate).not.toHaveBeenCalled();
    });

    it('gives up a new item on Escape or Cancel, without closing what holds the field', async () => {
        await showCreating();
        const outside = vi.fn();
        window.addEventListener('keydown', outside);
        onTestFinished(() => window.removeEventListener('keydown', outside));

        await field.click();
        await option('+ Add a new item…').click();
        await userEvent.keyboard('Mas');
        outside.mockClear();
        await userEvent.keyboard('{Escape}');
        await expect.element(field).toHaveFocus();
        expect(outside).not.toHaveBeenCalled();
        await expect.element(list).not.toBeInTheDocument();

        await field.click();
        await option('+ Add a new item…').click();
        await expect.element(newName).toHaveValue('');
        await cancel.click();
        await expect.element(field).toHaveFocus();
    });

    // BUG-44: a second request left, which the server refused as a duplicate.
    it.each([
        ['searched for', async () => {}],
        ['of a new item', () => option('+ Add a new item…').click()]
    ])('creates a name %s once when Enter is pressed twice', async (_, openNewItem) => {
        const { onCreate, props } = await showCreating();
        const created = Promise.withResolvers<Option>();
        onCreate.mockReturnValue(created.promise);

        await field.click();
        await openNewItem();
        await userEvent.keyboard('Mas Neuf{Enter}{Enter}');
        created.resolve({ id: 'new', name: 'Mas Neuf' });
        await expect.poll(() => props.value).toBe('new');

        expect(onCreate).toHaveBeenCalledOnce();
    });

    // BUG-45: the item created late took the place of what was chosen since.
    it('keeps what is chosen after a creation was cancelled, and offers its item', async () => {
        const { onCreate, props } = await showCreating();
        const { answer } = createLate(onCreate, props);

        await field.click();
        await option('+ Add a new item…').click();
        await userEvent.keyboard('Mas Neuf{Enter}');
        await cancel.click();
        await field.fill('Clos du Test');
        await userEvent.keyboard('{Enter}');
        expect(props.value).toBe('clos');
        await answer();

        expect(props.value).toBe('clos');
        await expect.element(field).toHaveValue('Clos du Test');
        await field.fill('mas');
        await expect.element(option('Mas Neuf')).toBeVisible();
    });

    const another = async () => {
        await field.fill('clos');
        await option('Clos du Test').click();
    };
    it.each([
        ['another option clicked', another, 'clos', 'Clos du Test'],
        ['another text typed', () => field.fill('Dom'), '', 'Dom'],
        ['Escape', () => userEvent.keyboard('{Escape}'), '', '']
    ])('is given up for %s meanwhile', async (_, act, value, text) => {
        const { onCreate, props } = await showCreating();
        const { answer } = createLate(onCreate, props);

        await field.click();
        await userEvent.keyboard('Mas Neuf{Enter}');
        await act();
        await answer();

        expect(props.value).toBe(value);
        await expect.element(field).toHaveValue(text);
    });

    it('is given up for its own item cleared, when the list offered it before the answer', async () => {
        const { onCreate, props } = await showCreating();
        const { answer } = createLate(onCreate, props);

        await field.click();
        await userEvent.keyboard('Mas Neuf{Enter}');
        props.options = [...producers, { id: 'new', name: 'Mas Neuf' }];
        await option('Mas Neuf').click();
        expect(props.value).toBe('new');
        await field.click();
        await option('Clear selection').click();
        await answer();

        expect(props.value).toBe('');
        await expect.element(field).toHaveValue('');
    });

    it('is given up by Cancel, which leaves the field empty', async () => {
        const { onCreate, props } = await showCreating();
        const { answer } = createLate(onCreate, props);

        await field.click();
        await option('+ Add a new item…').click();
        await userEvent.keyboard('Mas Neuf{Enter}');
        await cancel.click();
        await answer();

        expect(props.value).toBe('');
        await expect.element(field).toHaveValue('');
    });

    it('is given up for another new item, whose name is kept', async () => {
        const { onCreate, props } = await showCreating();
        const [first, last] = [createLate(onCreate, props), createLate(onCreate, props)];

        await field.click();
        await userEvent.keyboard('Mas Neuf{Enter}');
        await option('+ Add a new item…').click();
        await first.answer();
        expect(props.value).toBe('');
        await newName.fill('Mas Vieux');
        await userEvent.keyboard('{Enter}');
        await expect.element(page.getByRole('button', { name: 'Adding…' })).toBeDisabled();
        await userEvent.keyboard('x');
        await expect.element(add).toBeEnabled();
        await last.answer();

        expect(props.value).toBe('');
        await expect.element(newName).toHaveValue('Mas Vieuxx');
    });

    it('is given up for a value that its form sets meanwhile', async () => {
        const { onCreate, props } = await showCreating();
        const { answer } = createLate(onCreate, props);

        await field.click();
        await userEvent.keyboard('Mas Neuf{Enter}');
        props.value = 'domaine';
        await expect.element(field).toHaveValue('Domaine du Bois');
        await answer();

        expect(props.value).toBe('domaine');
        await expect.element(field).toHaveValue('Domaine du Bois');
    });

    it('is chosen when it was cancelled, then asked for again before the answer', async () => {
        const { onCreate, props } = await showCreating();
        const { answer } = createLate(onCreate, props);

        await field.click();
        await option('+ Add a new item…').click();
        await userEvent.keyboard('Mas Neuf{Enter}');
        await cancel.click();
        await field.fill('mas neuf');
        await userEvent.keyboard('{Enter}');
        await answer();

        expect(props.value).toBe('new');
        expect(onCreate).toHaveBeenCalledOnce();
    });

    it('is chosen when it was searched for, then typed as a new item', async () => {
        const { onCreate, props } = await showCreating();
        const { answer } = createLate(onCreate, props);

        await field.click();
        await userEvent.keyboard('Mas Neuf{Enter}');
        await option('+ Add a new item…').click();
        await userEvent.keyboard('Mas Neuf{Enter}');
        await answer();

        await expect.element(field).toHaveValue('Mas Neuf');
        await expect.element(newName).not.toBeInTheDocument();
        expect(props.value).toBe('new');
        expect(onCreate).toHaveBeenCalledOnce();
    });

    it('leaves the choice to the last of two names created', async () => {
        const { onCreate, props } = await showCreating();
        const [first, last] = [createLate(onCreate, props), createLate(onCreate, props, 'last')];

        await field.click();
        await userEvent.keyboard('Mas Neuf{Enter}');
        await field.fill('Mas Vieux');
        await userEvent.keyboard('{Enter}');
        await first.answer();
        expect(props.value).toBe('');
        await expect.element(field).toHaveValue('Mas Vieux');
        await userEvent.keyboard('{Enter}');
        await last.answer();

        expect(props.value).toBe('last');
        expect(onCreate.mock.calls).toEqual([['Mas Neuf'], ['Mas Vieux']]);
    });
});
