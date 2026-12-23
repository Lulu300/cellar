import { beforeEach, describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import type { FoundBottle } from '#lib/api/bottle-lookup.js';
import { formatLocaleDate } from '#lib/components/forms/locale-date.js';
import { today } from '#lib/utils/format.js';
import { answerCamera, camera, reader } from '../../../test/browser/camera';
import { show, toast } from '../../../test/browser/render.svelte';
import { answerRequests, apiRefusal } from '../../../test/browser/requests';
import { page as appPage } from '../../../test/browser/sveltekit.svelte';
import BulkBarcodeDialog from './BulkBarcodeDialog.svelte';
import type { BarcodedBottle } from './bulk-barcode.js';

const dialog = page.getByRole('dialog', { name: 'Bulk entry' });
const codes = dialog.getByRole('textbox', { name: 'Codes (one per line)' });
const check = dialog.getByRole('button', { name: 'Check' });
const summary = dialog.getByText(/bottles? found/i);
const button = (name: string | RegExp) => dialog.getByRole('button', { name });

const cases = [
    { id: 'a1', name: 'A1', capacity: 6, containerId: 'rack' },
    { id: 'a2', name: 'A2', capacity: 2, containerId: 'rack' }
];

/** A bottle as GET /api/bottles gives it. */
function bottle(id: string, barcode: string, values: object = {}) {
    return {
        id,
        barcode,
        vintage: 2019,
        availability: 'available',
        storageCaseId: 'a1',
        storageCase: cases[0],
        definition: { name: `Clos ${id}`, producer: 'Domaine du Test' },
        ...values
    } as unknown as FoundBottle;
}

const one = bottle('one', 'CEL0000001');
const two = bottle('two', 'CEL0000002');
const homeless = bottle('homeless', 'CEL0000003', {
    availability: 'out_of_cellar',
    storageCaseId: null,
    storageCase: null
});

const found = (...bottles: FoundBottle[]) => Response.json(bottles);
/** What the choice of a case reads: the cases, their containers and how full each one is. */
const storage = (occupancy: Record<string, number> = {}) =>
    [cases, [{ id: 'rack', name: 'Rack' }], occupancy].map((body) => Response.json(body));

let onBottlesChanged = vi.fn();
beforeEach(() => (onBottlesChanged = vi.fn()));

const showDialog = (...bottles: FoundBottle[]) =>
    show(BulkBarcodeDialog, {
        open: true,
        bottles: [one, two, homeless, ...bottles] as unknown as BarcodedBottle[],
        onBottlesChanged
    });

/** Types `text` and checks its codes, which the next answer finds. */
async function checkCodes(text: string) {
    await codes.fill(text);
    await check.click();
    await expect.element(summary).toHaveFocus();
}

async function chooseCase(name: string | RegExp) {
    await dialog.getByRole('combobox', { name: 'New location' }).click();
    await page.getByRole('option', { name }).click();
}

const close = () => userEvent.keyboard('{Escape}');

describe('BulkBarcodeDialog', () => {
    it('marks the bottles of the codes as consumed, then starts empty again', async () => {
        const props = await showDialog();
        await expect.element(check).toBeDisabled();
        await expect.element(check).toHaveAccessibleDescription('No code');
        const answer = Promise.withResolvers<Response>();
        const sent = answerRequests(found(one, two), answer.promise);

        await codes.fill('CEL0000001; 2');
        await expect.element(dialog).toMatchTextContent('2 codes');
        await check.click();
        await expect.element(summary).toHaveTextContent('2 bottles found');
        await expect.element(button('Choose an action')).toBeDisabled();
        await button(/^Consume/).click();
        const date = dialog.getByLabelText('Consumed date');
        await expect.element(date).toHaveValue(formatLocaleDate(today(), 'en'));
        await date.fill('01/02/2024');
        await dialog.getByRole('textbox', { name: 'Notes (optional)' }).fill(' With friends ');
        await button('Mark 2 bottles as consumed').click();

        // Closing now, then opening again, could send the change twice.
        await expect.element(button('Updating…')).toBeDisabled();
        await close();
        await expect.element(dialog).toBeVisible();
        answer.resolve(Response.json([]));
        await expect.element(toast('2 bottles updated')).toBeVisible();
        await expect.element(dialog).not.toBeInTheDocument();
        expect(onBottlesChanged).toHaveBeenCalledOnce();
        expect(sent).toEqual([
            {
                method: 'GET',
                url: '/api/bottles?barcode=CEL0000001&barcode=CEL0000002',
                body: undefined
            },
            {
                method: 'PATCH',
                url: '/api/bottles',
                body: {
                    ids: ['one', 'two'],
                    changes: { availability: 'consumed', consumedDate: '2024-01-02' },
                    addedNote: 'With friends'
                }
            }
        ]);

        props.open = true;
        await expect.element(codes).toHaveValue('');
    });

    it('keeps the codes when the server refuses to check them', async () => {
        await showDialog();
        answerRequests(apiRefusal(503, 'writes_held'), found(one));
        await codes.fill('1');

        await check.click();
        await expect.element(toast(/A restore, an import or a wipe is in progress/)).toBeVisible();
        await expect.element(codes).toHaveValue('1');
        await check.click();

        await expect.element(summary).toHaveTextContent('1 bottle found');
    });

    it('ignores the answer of a check given up', async () => {
        const props = await showDialog();
        const answer = Promise.withResolvers<Response>();
        const sent = answerRequests(answer.promise, found(two));
        await codes.fill('1');
        await check.click();
        await expect.poll(() => sent).toHaveLength(1);
        await close();
        await expect.element(dialog).not.toBeInTheDocument();
        props.open = true;
        await codes.fill('2');

        answer.resolve(found(one));
        await check.click();

        await expect.element(summary).toBeVisible();
        await expect.element(dialog).toMatchTextContent('Clos two 2019');
        await expect.element(dialog).not.toMatchTextContent('Clos one 2019');
    });

    it('updates each bottle once, among those found, chosen and ticked', async () => {
        const twins = [bottle('left', 'CAVE000009'), bottle('right', 'RACK000009')];
        await showDialog(...twins);
        const sent = answerRequests(found(one, two, ...twins), Response.json([]));

        await checkCodes('CEL0000001\n0000001\nCEL0000002\n9\n777');
        await expect.element(summary).toHaveTextContent('2 bottles found, 2 lines to check');
        await expect.element(dialog.getByText('Already in the list')).toBeVisible();
        await expect.element(dialog.getByText('Not found', { exact: true })).toBeVisible();
        await button(/^Take out of cellar/).click();
        await dialog.getByRole('checkbox', { name: 'CEL0000002' }).click();
        await expect.element(button('Take 1 bottle out of the cellar')).toBeEnabled();
        await dialog.getByRole('combobox', { name: 'Bottle for code 9' }).click();
        await page
            .getByRole('option', { name: 'RACK000009 · Clos right 2019 · Available' })
            .click();
        await button('Take 2 bottles out of the cellar').click();

        await expect.element(toast('2 bottles updated')).toBeVisible();
        expect(sent[1].body).toEqual({
            ids: ['one', 'right'],
            changes: { availability: 'out_of_cellar' }
        });
    });

    it('moves the bottles to the case chosen, but not those already there', async () => {
        await showDialog();
        const sent = answerRequests(found(one, homeless), ...storage({ a1: 1 }), Response.json([]));
        await checkCodes('1 3');

        await button(/^Move/).click();
        await expect.element(button('Choose a location')).toBeDisabled();
        await chooseCase(/^A1/);
        await expect.element(dialog).toMatchTextContent('No change');
        await button('Move 1 bottle').click();

        await expect.element(toast('1 bottle updated')).toBeVisible();
        expect(sent.at(-1)).toMatchObject({
            method: 'PATCH',
            body: { ids: ['homeless'], changes: { storageCaseId: 'a1' } }
        });
    });

    it('moves no bottle while the cases could not be loaded, and loads them again', async () => {
        await showDialog();
        answerRequests(found(one, homeless), 'lost', 'lost', 'lost', ...storage());
        await checkCodes('1 3');
        const apply = button('Choose a location');

        await button(/^Move/).click();
        await expect
            .element(dialog.getByRole('alert'))
            .toHaveTextContent('The storage cases could not be loaded.');
        await expect.element(apply).toBeDisabled();
        await expect
            .element(apply)
            .toHaveAccessibleDescription('The storage cases could not be loaded.');
        await button('Try again').click();
        await expect.element(dialog.getByRole('combobox', { name: 'New location' })).toHaveFocus();
        await chooseCase(/^A2/);

        await expect.element(button('Move 2 bottles')).toBeEnabled();
    });

    it('refuses a case that has no room for all the bottles ticked', async () => {
        await showDialog();
        answerRequests(found(one, two), ...storage({ a1: 2, a2: 1 }));
        await checkCodes('CEL0000001 CEL0000002');
        await button(/^Move/).click();
        await dialog.getByRole('combobox', { name: 'New location' }).click();
        await expect
            .element(page.getByRole('option', { name: /^A2/ }))
            .toHaveAttribute('aria-disabled', 'true');
        await close();

        // The case has room for one of them.
        const second = dialog.getByRole('checkbox', { name: 'CEL0000002' });
        await second.click();
        await chooseCase(/^A2/);
        await expect.element(button('Move 1 bottle')).toBeEnabled();
        await second.click();

        await expect.element(button('Move 2 bottles')).toBeDisabled();
        await expect
            .element(dialog.getByRole('alert'))
            .toMatchTextContent('Case will be overfilled');
    });

    it('puts bottles back where they were, or in another case', async () => {
        const out = bottle('out', 'CEL0000004', { availability: 'out_of_cellar' });
        await showDialog(out);
        const sent = answerRequests(
            found(homeless, out),
            ...storage(),
            ...storage(),
            Response.json([])
        );
        await checkCodes('3 4');

        await button(/^Put back in cellar/).click();
        await expect
            .element(dialog)
            .toMatchTextContent('1 bottle will go back to the cellar without a location.');
        await expect.element(button('Put 2 bottles back in the cellar')).toBeEnabled();
        const elsewhere = async () => {
            await button('Store elsewhere').click();
            await expect.element(button('Choose a location')).toBeDisabled();
            await dialog.getByRole('combobox').click();
            await page.getByRole('option', { name: /^A1/ }).click();
        };
        await elsewhere();
        await expect.element(dialog).not.toMatchTextContent('without a location');
        // Back to their own places, which forgets the case
        await button('Keep their location').click();
        await expect.element(dialog).toMatchTextContent('without a location');
        await elsewhere();
        await button('Put 2 bottles back in the cellar').click();

        await expect.element(toast('2 bottles updated')).toBeVisible();
        expect(sent.at(-1)!.body).toEqual({
            ids: ['homeless', 'out'],
            changes: { availability: 'available', storageCaseId: 'a1' }
        });
    });

    it('keeps the action when it is refused, and sends it on a new try', async () => {
        await showDialog();
        const sent = answerRequests(
            found(one),
            apiRefusal(503, 'writes_held'),
            'lost',
            Response.json([])
        );
        await checkCodes('1');
        await button(/^Consume/).click();
        const note = dialog.getByRole('textbox', { name: 'Notes (optional)' });
        await note.fill('With friends');
        const apply = button('Mark 1 bottle as consumed');

        await apply.click();
        await expect.element(toast(/A restore, an import or a wipe is in progress/)).toBeVisible();
        await apply.click();
        await expect.element(toast(/server could not be reached/)).toBeVisible();
        await expect.element(note).toHaveValue('With friends');
        expect(onBottlesChanged).not.toHaveBeenCalled();
        await apply.click();

        await expect.element(dialog).not.toBeInTheDocument();
        expect(sent.slice(2)).toEqual([sent[1], sent[1]]);
    });

    it('takes away the bottles deleted elsewhere, and shows the others as they are now', async () => {
        await showDialog();
        const sent = answerRequests(
            found(one, two),
            apiRefusal(404, 'not_found', { ids: ['one'] }),
            found({ ...two, availability: 'out_of_cellar' } as FoundBottle)
        );
        await checkCodes('1 2');
        await button(/^Take out of cellar/).click();

        await button('Take 2 bottles out of the cellar').click();

        await expect.element(toast('1 of these bottles no longer exists.')).toBeVisible();
        await expect.element(summary).toHaveTextContent('1 bottle found');
        await expect.element(dialog).not.toMatchTextContent('Clos one');
        await expect.element(dialog).toMatchTextContent('No change');
        await expect.element(button('No bottle to update')).toBeDisabled();
        expect(sent[2].url).toBe('/api/bottles?id=two');
        expect(onBottlesChanged).toHaveBeenCalledOnce();
    });

    it('does not move a bottle drunk elsewhere since the check', async () => {
        await showDialog();
        answerRequests(
            found(one, two),
            ...storage(),
            apiRefusal(404, 'not_found', { ids: ['one'] }),
            found({ ...two, availability: 'consumed' } as FoundBottle)
        );
        await checkCodes('1 2');
        await button(/^Move/).click();
        await chooseCase(/^A2/);

        await button('Move 2 bottles').click();

        await expect.element(dialog).toMatchTextContent('Consumed: cannot be moved');
        await expect.element(button('No bottle to update')).toBeDisabled();
    });

    it('asks to log in before it changes a bottle', async () => {
        appPage.data = { ...appPage.data, authenticated: false };
        await showDialog();
        answerRequests(found(one));
        await checkCodes('1');

        await button(/^Take out of cellar/).click();
        await button('Take 1 bottle out of the cellar').click();

        await expect.element(toast('Please log in to change bottle availability')).toBeVisible();
        await expect.element(button('Take 1 bottle out of the cellar')).toBeEnabled();
    });

    it('goes back to the codes, to correct them or once opened again', async () => {
        const props = await showDialog();
        // An unknown code sends nothing.
        answerRequests(found(one));
        await checkCodes('777');
        await expect.element(summary).toHaveTextContent('No bottle found, 1 line to check');

        await button('Edit list').click();
        await expect.element(codes).toHaveValue('777');
        await checkCodes('1');
        await expect.element(summary).toHaveTextContent('1 bottle found');
        await close();
        await expect.element(dialog).not.toBeInTheDocument();
        props.open = true;

        await expect.element(codes).toHaveValue('1');
    });

    it('adds each code scanned on its own line', async () => {
        await showDialog();
        answerCamera(camera().stream);
        await codes.fill('CEL0000001');

        await button('Continuous scan').click();
        const scanner = page.getByRole('dialog', { name: 'Scan QR code' });
        for (const code of ['CEL0000002', ' CEL0000003 ']) {
            reader.inView = code;
            await expect.element(scanner).toMatchTextContent(`Last: ${code.trim()}`);
        }
        await scanner.getByRole('button', { name: 'Done' }).click();

        await expect.element(codes).toHaveValue('CEL0000001\nCEL0000002\nCEL0000003\n');
        await expect.element(dialog).toMatchTextContent('3 codes');
    });
});
