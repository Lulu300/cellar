import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { registerLoginDialog } from '#lib/components/layout/login-prompt.js';
import { answerCamera, camera, reader } from '../../../test/browser/camera';
import { show, toast } from '../../../test/browser/render.svelte';
import { answerRequests, apiRefusal } from '../../../test/browser/requests';
import { page as appPage } from '../../../test/browser/sveltekit.svelte';
import CaseInventoryDialog from './CaseInventoryDialog.svelte';

const dialog = page.getByRole('dialog', { name: 'Inventory · A1 · Rack' });
const scanner = page.getByRole('dialog', { name: 'Scan QR code' });
const moving = page.getByRole('dialog', { name: 'Change location' });
const code = dialog.getByRole('textbox', { name: 'Barcode' });
const count = dialog.getByRole('status');
const button = (name: string) => dialog.getByRole('button', { name });
const section = (title: RegExp) => dialog.getByRole('heading', { name: title });
const move = button('Move to A1 · Rack…');
const FAILED = 'The bottles could not be loaded. Please try again.';

const wine = (name: string) => ({ name, producer: 'Mas du Test', color: 'Red' });
const bottle = (id: string, name: string, barcode: string | null, place = 'a1') => ({
    id,
    barcode,
    vintage: 2018,
    format: '75 cl',
    availability: 'available',
    storageCaseId: place,
    storageCase: { id: place, name: place.toUpperCase() },
    definition: wine(name)
});
const clos = bottle('bottle-clos', 'Clos', 'WINE000001');
const plain = bottle('bottle-plain', 'Mas', null);
/** In case B1, where only its label tells it. */
const other = bottle('bottle-other', 'Graves', 'WINE000002', 'b1');

/** GET /api/storage-cases/a1/inventory: two bottles expected, and the labels of two others. */
const inventory = (bottles = [clos, plain]) =>
    Response.json({
        bottles,
        wines: [wine('Graves')],
        cases: [{ id: 'b1', name: 'B1' }],
        labels: [
            ['WINE000002', 'other', 2018, 0, '75 cl', 0, 'available'],
            ['WINE000003', 'taken', 2015, 0, '75 cl', null, 'out_of_cellar']
        ]
    });

async function showCount(...answers: Parameters<typeof answerRequests>) {
    const sent = answerRequests(...(answers.length ? answers : [inventory()]));
    const onClose = vi.fn();
    const onChanged = vi.fn(async () => {});
    await show(CaseInventoryDialog, {
        storageCase: { id: 'a1', name: 'A1' },
        caseNames: new Map([['a1', 'A1 · Rack']]),
        onClose,
        onChanged
    });
    return { sent, onClose, onChanged };
}

async function enter(...codes: string[]) {
    for (const value of codes) {
        await code.fill(value);
        await userEvent.keyboard('{Enter}');
    }
}

/** What the dialog that moves the bottle loads: the cases, their containers and bottles. */
const cases = () => [
    Response.json([
        { id: 'a1', name: 'A1', capacity: 6, containerId: 'a' },
        { id: 'b1', name: 'B1', capacity: 6, containerId: 'b' }
    ]),
    Response.json([
        { id: 'a', name: 'A' },
        { id: 'b', name: 'B' }
    ]),
    Response.json({ a1: 2, b1: 1 })
];

describe('the count of CaseInventoryDialog', () => {
    it('counts the codes that the camera reads, and says what each one is', async () => {
        await showCount();
        await expect.element(count).toHaveTextContent('Expected bottles found · 0/2');
        const { stream, track } = camera();
        answerCamera(stream);
        reader.inView = 'WINE000001';

        await button('Scan').click();
        const feedback = scanner.getByRole('status');
        await expect
            .element(feedback)
            .toHaveTextContent(
                'Expected bottles found · 1/2 · WINE000001 · Clos 2018 · Found here'
            );
        reader.inView = 'WINE000002';
        await expect.element(feedback).toMatchTextContent(/Graves 2018 · Unexpected bottles/);
        reader.inView = 'OLD-7';
        await expect.element(feedback).toMatchTextContent(/OLD-7 · Unknown codes/);
        await scanner.getByRole('button', { name: 'Done' }).click();

        await expect.element(scanner).not.toBeInTheDocument();
        expect(track.readyState).toBe('ended');
        await expect.element(count).toMatchTextContent(/Expected bottles found · 1\/2/);
        await expect.element(section(/^Unexpected bottles \(1\)/)).toBeVisible();
        await expect.element(section(/^Unknown codes \(1\)/)).toBeVisible();
    });

    it('takes back each reading, and gives the focus back to the code', async () => {
        await showCount();
        await enter(' WINE000001 ', 'WINE000001', 'WINE000003', 'OLD-7');
        await expect.element(section(/^Repeat scans \(1\)/)).toBeVisible();

        for (const [name, title] of [
            ['Keep one reading of WINE000001', /^Repeat scans/],
            ['Remove OLD-7 from the count', /^Unknown codes/],
            ['Remove WINE000003 from the count', /^Unexpected bottles/]
        ] as const) {
            await button(name).click();
            await expect.element(section(title)).not.toBeInTheDocument();
            await expect.element(code).toHaveFocus();
        }

        await expect.element(count).toHaveTextContent('Expected bottles found · 1/2');
        await expect.element(code).toHaveValue('');
        await expect.element(button('Add')).toBeDisabled();
    });

    it('ticks a bottle without a label, and unticks one that was read', async () => {
        await showCount();
        await enter('WINE000001');
        const box = (name: RegExp) => dialog.getByRole('checkbox', { name });

        await expect.element(box(/^Mas 2018/)).toHaveAccessibleName(/Without barcode · #bottle-p/);
        await box(/^Mas 2018/).click();
        await expect.element(count).toHaveTextContent('Expected bottles found · 2/2');
        await expect.element(section(/^Still missing \(0\)/)).toBeVisible();
        await box(/^Clos 2018/).click();

        await expect.element(section(/^Still missing \(1\)/)).toBeVisible();
        await expect.element(box(/^Clos 2018/)).not.toBeChecked();
    });

    it('says where an unexpected bottle is, and offers to move only one in the cellar', async () => {
        await showCount();

        await enter('WINE000003');
        await expect.element(dialog.getByText('Out of cellar')).toBeVisible();
        await expect.element(move).not.toBeInTheDocument();
        await enter('WINE000002');

        await expect.element(dialog.getByText('B1', { exact: true })).toBeVisible();
        await expect.element(move).toBeVisible();
    });

    it('says that the bottles could not be loaded, and tries again', async () => {
        const { onChanged, onClose } = await showCount(apiRefusal(500, 'internal_error'));
        await expect.element(dialog.getByRole('alert')).toHaveTextContent(FAILED);
        await expect.element(code).not.toBeInTheDocument();
        const loaded = Promise.withResolvers<Response>();
        answerRequests(loaded.promise);

        await button('Try again').click();
        await expect.element(dialog.getByText('Loading bottles…')).toBeVisible();
        loaded.resolve(inventory());

        await expect.element(count).toHaveTextContent('Expected bottles found · 0/2');
        expect(onChanged).not.toHaveBeenCalled();
        await userEvent.keyboard('{Escape}');
        expect(onClose).toHaveBeenCalledOnce();
    });
});

describe('a bottle moved from CaseInventoryDialog', () => {
    it('goes to the case once confirmed, and the count goes on with what was read', async () => {
        const { sent, onChanged } = await showCount();
        await enter('WINE000001', 'WINE000002');
        answerRequests(inventory(), Response.json([other]), ...cases());

        await move.click();
        await expect.element(moving).toMatchTextContent(/Graves 2018/);
        const confirm = moving.getByRole('button', { name: 'Confirm' });
        await expect.element(confirm).toBeEnabled();
        const moved = { ...other, storageCaseId: 'a1', storageCase: { id: 'a1', name: 'A1' } };
        answerRequests(Response.json([moved]), inventory([clos, plain, moved]));
        await confirm.click();

        await expect.element(toast('1 bottle moved')).toBeVisible();
        await expect.element(moving).not.toBeInTheDocument();
        await expect.element(count).toMatchTextContent(/Expected bottles found · 2\/3/);
        await expect.element(section(/^Unexpected bottles/)).not.toBeInTheDocument();
        expect(onChanged).toHaveBeenCalledOnce();
        expect(sent.filter(({ method }) => method !== 'GET')).toEqual([
            {
                method: 'PATCH',
                url: '/api/bottles',
                body: { ids: ['bottle-other'], changes: { storageCaseId: 'a1' } }
            }
        ]);
    });

    it('stays where it is when the server cannot be reached, and can be moved again', async () => {
        await showCount();
        await enter('WINE000001', 'WINE000002');
        answerRequests('lost', inventory());

        await move.click();
        await expect.element(dialog.getByRole('alert')).toHaveTextContent(FAILED);
        await button('Try again').click();
        await expect.element(count).toMatchTextContent(/Expected bottles found · 1\/2/);
        answerRequests(inventory(), Response.json([other]), ...cases(), 'lost');
        await move.click();
        const confirm = moving.getByRole('button', { name: 'Confirm' });
        await confirm.click();

        await expect.element(toast(/server could not be reached/)).toBeVisible();
        await expect.element(confirm).toBeEnabled();
        await moving.getByRole('button', { name: 'Cancel' }).click();
        await expect.element(moving).not.toBeInTheDocument();
        await expect.element(move).toBeVisible();
    });

    it('leaves the count when it was deleted elsewhere meanwhile', async () => {
        const { onChanged } = await showCount();
        await enter('WINE000002');
        answerRequests(inventory(), Response.json([other]), ...cases());
        await move.click();
        const confirm = moving.getByRole('button', { name: 'Confirm' });
        await expect.element(confirm).toBeEnabled();
        const { bottles, wines, cases: places } = await inventory().json();
        answerRequests(
            apiRefusal(404, 'not_found', { ids: ['bottle-other'] }),
            Response.json({ bottles, wines, cases: places, labels: [] })
        );

        await confirm.click();

        await expect.element(toast(/no longer exists/)).toBeVisible();
        await expect.element(moving).not.toBeInTheDocument();
        await expect.element(section(/^Unknown codes \(1\)/)).toBeVisible();
        expect(onChanged).toHaveBeenCalledOnce();
    });

    it('asks a visitor to log in, and loads nothing', async () => {
        appPage.data = { ...appPage.data, authenticated: false };
        const showLogin = vi.fn();
        onTestFinished(registerLoginDialog(showLogin));
        const { sent } = await showCount();
        await enter('WINE000002');

        await move.click();

        await expect.poll(() => showLogin).toHaveBeenCalledOnce();
        expect(sent).toHaveLength(1);
    });
});
