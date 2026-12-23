import { describe, expect, it, vi } from 'vitest';
import { page, userEvent, type Locator } from 'vitest/browser';
import NameBackupDialog from '#lib/components/admin/backups/NameBackupDialog.svelte';
import AccessCodeDialog from '#lib/components/admin/dialogs/AccessCodeDialog.svelte';
import BackupSettingsDialog from '#lib/components/admin/dialogs/BackupSettingsDialog.svelte';
import BarcodeSettingsDialog from '#lib/components/admin/dialogs/BarcodeSettingsDialog.svelte';
import CsvExportDialog from '#lib/components/admin/dialogs/CsvExportDialog.svelte';
import ImageRenameDialog from '#lib/components/admin/dialogs/ImageRenameDialog.svelte';
import MergeProducersDialog from '#lib/components/admin/dialogs/MergeProducersDialog.svelte';
import SessionTimeoutDialog from '#lib/components/admin/dialogs/SessionTimeoutDialog.svelte';
import { REFERENCE_ENTITIES } from '#lib/components/admin/entities.js';
import EntityFormDialog from '#lib/components/admin/EntityFormDialog.svelte';
import { LabelOptions } from '#lib/components/barcode/label-options.svelte.js';
import PresetManager from '#lib/components/barcode/PresetManager.svelte';
import { askToLogIn } from '#lib/components/layout/login-prompt.js';
import LoginDialog from '#lib/components/layout/LoginDialog.svelte';
import ProducerForm from '#lib/components/producers/ProducerForm.svelte';
import { ContainerDraft } from '#lib/components/storage/container-draft.svelte.js';
import ContainerDialog from '#lib/components/storage/ContainerDialog.svelte';
import WishDialog from '#lib/components/wishlist/WishDialog.svelte';
import type { Wish } from '#lib/components/wishlist/wishes.js';
import type { ProducerDTO } from '#lib/shared/dto.js';
import { show, toast } from '../../../test/browser/render.svelte';
import { answerRequests, apiRefusal } from '../../../test/browser/requests';

const button = (name: string) => page.getByRole('button', { name, exact: true });
const status = page.getByRole('status');
const wish = { id: 'wish', text: 'Clos du Test', wine: null, note: '', quantity: 1 } as Wish;
const producers = ['Mas', 'Clos'].map((name) => ({ id: name, name, wineCount: 1 }) as ProducerDTO);

const showRename = () =>
    show(ImageRenameDialog, { open: true, image: { id: 'label', filename: 'label.jpg' } });
const newName = page.getByRole('textbox', { name: 'New name' });

/** Each form: how to show it, what to fill before the save, a field of it, and its button. */
const forms: [string, () => Promise<unknown>, Record<string, string>, Locator, string][] = [
    [
        'a table entry',
        () =>
            show(EntityFormDialog, {
                open: true,
                entity: REFERENCE_ENTITIES.countries,
                editing: null,
                items: [],
                parents: []
            }),
        { 'Country name': 'Italy' },
        page.getByLabelText('Country name'),
        'Add'
    ],
    [
        'the barcode settings',
        () =>
            show(BarcodeSettingsDialog, {
                open: true,
                settings: { autoGeneration: true, prefix: 'CEL', startNumber: 1 },
                onConflictInfo: vi.fn()
            }),
        {},
        page.getByLabelText('Starting number'),
        'Save'
    ],
    [
        'the backup settings',
        () =>
            show(BackupSettingsDialog, {
                open: true,
                settings: {
                    autoBackupEnabled: true,
                    autoBackupInterval: 24,
                    autoBackupKeepCount: 7,
                    lastAutoBackup: '',
                    autoBackupMode: 'internal',
                    autoExportIncludeImages: false,
                    hasBackupToken: false
                }
            }),
        {},
        page.getByLabelText('Backup interval (hours)'),
        'Save'
    ],
    [
        'the access code',
        () => show(AccessCodeDialog, { open: true }),
        {
            'Current access code': 'old-code',
            'New access code': 'new-code',
            'Confirm access code': 'new-code'
        },
        page.getByLabelText('New access code'),
        'Change access code'
    ],
    [
        'the session timeout',
        () => show(SessionTimeoutDialog, { open: true, hours: 12 }),
        {},
        page.getByLabelText('Timeout (hours)'),
        'Save'
    ],
    ['the name of an image', showRename, { 'New name': 'clos.jpg' }, newName, 'Rename'],
    [
        'the merge of two producers',
        async () => {
            await show(MergeProducersDialog, { open: true, producers, imageUrls: new Map() });
            for (const [field, name] of [
                ['Producer kept', 'Mas'],
                ['Producer merged into it, then deleted', 'Clos']
            ]) {
                await page.getByRole('combobox', { name: field }).fill(name);
                await userEvent.keyboard('{Enter}');
            }
        },
        {},
        page.getByRole('combobox', { name: 'Producer kept' }),
        'Merge'
    ],
    [
        'a container',
        () => show(ContainerDialog, { open: true, draft: ContainerDraft.create() }),
        { 'Container name': 'Fridge' },
        page.getByRole('textbox', { name: 'Container name' }),
        'Create container'
    ],
    [
        'a label preset',
        async () => {
            await show(PresetManager, { presets: [], options: new LabelOptions(() => 'WINE') });
            await button('Save new preset').click();
        },
        { 'Preset name': 'Office' },
        page.getByLabelText('Preset name'),
        'Save new preset'
    ],
    [
        'a wish',
        () => show(WishDialog, { wish, onClose: vi.fn() }),
        {},
        page.getByRole('textbox', { name: 'Notes' }),
        'Save'
    ],
    [
        'a producer',
        () =>
            show(ProducerForm, {
                producer: null,
                thisOpening: () => () => true,
                onSaved: vi.fn(),
                onCancel: vi.fn()
            }),
        { 'Producer name *': 'Mas' },
        page.getByLabelText('Website'),
        'Save'
    ],
    [
        'a CSV export',
        async () => {
            await show(CsvExportDialog, { open: true });
            await button('Select all').click();
        },
        {},
        page.getByLabelText('Custom filename (optional)'),
        'Export CSV files'
    ]
];

const opacity = (element: Element) => Number(getComputedStyle(element).opacity);

describe('the fields of a form whose save is running', () => {
    it.each(forms)('are locked for %s, then as they were', async (_, open, fill, field, save) => {
        await open();
        for (const [name, value] of Object.entries(fill)) {
            await page.getByLabelText(name, { exact: true }).fill(value);
        }
        await expect.element(field).toBeVisible();
        const input = field.element() as HTMLInputElement;
        const value = input.value;
        const answer = Promise.withResolvers<Response>();
        answerRequests(answer.promise);

        await button(save).last().click();
        await expect.poll(() => input.closest('[inert]')).not.toBeNull();
        await expect.element(status).toHaveFocus();
        expect(status.element().closest('[inert]')).toBeNull();
        answer.resolve(apiRefusal(503, 'writes_held'));

        await expect.poll(() => input.closest('[inert]')).toBeNull();
        await expect.element(status).toHaveTextContent('');
        expect(input.value).toBe(value);
        await expect.element(button(save).last()).toHaveFocus();
    });

    it('is locked while the page creates a named backup', async () => {
        const props = { open: true, kind: 'backup' as const, busy: false, onCreate: vi.fn() };
        const shown = await show(NameBackupDialog, props);
        const name = page.getByRole('textbox').element();

        shown.busy = true;

        await expect.poll(() => name.closest('[inert]')).not.toBeNull();
        await expect.element(status).toHaveFocus();
        await expect.element(button('Cancel')).toBeEnabled();
    });

    it('take nothing typed or clicked, and the focus goes back to the field that had it', async () => {
        await showRename();
        const answer = Promise.withResolvers<Response>();
        answerRequests(answer.promise);

        await newName.fill('clos.jpg');
        const input = newName.element() as HTMLInputElement;
        await userEvent.keyboard('{Enter}');
        await expect.element(status).toHaveFocus();
        await expect.element(status).toHaveTextContent('Saving…');
        input.focus();
        await userEvent.keyboard('typed');
        await expect.element(status).toHaveFocus();
        answer.resolve(apiRefusal(503, 'writes_held'));

        await expect.element(toast(/A restore, an import or a wipe/)).toBeVisible();
        await expect.element(newName).toHaveFocus();
        await userEvent.keyboard('{End}2');
        await expect.element(newName).toHaveValue('clos.jpg2');
    });

    it('leave Cancel next in the order of the keyboard, and the focus there', async () => {
        await showRename();
        const answer = Promise.withResolvers<Response>();
        answerRequests(answer.promise);
        await newName.fill('clos.jpg');
        await userEvent.keyboard('{Enter}');
        await expect.element(status).toHaveFocus();

        await userEvent.keyboard('{Tab}');
        await expect.element(button('Cancel')).toHaveFocus();
        answer.resolve(apiRefusal(503, 'writes_held'));

        await expect.element(toast(/A restore, an import or a wipe/)).toBeVisible();
        await expect.element(status).toHaveTextContent('');
        await expect.element(button('Cancel')).toHaveFocus();
    });

    it.each(['before', 'after'])(
        'get the focus back once the login that their save asked for is closed, %s its end',
        async (when) => {
            await show(LoginDialog, { oncancel: vi.fn() });
            await showRename();
            const answer = Promise.withResolvers<Response>();
            answerRequests(answer.promise);
            await newName.fill('clos.jpg');
            await userEvent.keyboard('{Enter}');
            await expect.element(status).toHaveFocus();
            const input = newName.element();
            const end = async () => {
                answer.resolve(apiRefusal(401, 'unauthenticated'));
                await expect.poll(() => input.closest('[inert]')).toBeNull();
            };

            askToLogIn();
            const login = page.getByRole('dialog', { name: /access code/i });
            await expect.element(login).toBeVisible();
            await expect.poll(() => login.element().contains(document.activeElement)).toBe(true);
            if (when === 'after') await end();
            await login.getByRole('button', { name: 'Cancel' }).click();
            await expect.element(login).not.toBeInTheDocument();
            if (when === 'before') await end();

            await expect.element(newName).toHaveFocus();
        }
    );

    it('are dimmed for a save that lasts, not for a short one', async () => {
        await showRename();
        const answer = Promise.withResolvers<Response>();
        answerRequests(answer.promise);
        await newName.fill('clos.jpg');
        const input = newName.element();

        await userEvent.keyboard('{Enter}');
        await expect.poll(() => input.closest('[inert]')).not.toBeNull();
        const fields = input.closest('[inert]')!;
        expect(opacity(fields)).toBe(1);
        await expect.poll(() => opacity(fields)).toBeCloseTo(0.6);
        answer.resolve(apiRefusal(503, 'writes_held'));

        await expect.poll(() => input.closest('[inert]')).toBeNull();
        expect(opacity(fields)).toBe(1);
    });

    it('stay free in a dialog opened again during the save of its last opening', async () => {
        const props = await showRename();
        const answer = Promise.withResolvers<Response>();
        answerRequests(answer.promise);
        await newName.fill('clos.jpg');
        await button('Rename').click();
        await button('Cancel').click();
        await expect.element(page.getByRole('dialog')).not.toBeInTheDocument();

        props.open = true;
        await newName.fill('mas.jpg');

        expect(newName.element().closest('[inert]')).toBeNull();
        answer.resolve(Response.json({ wines: [] }));
        await expect.element(toast('Image renamed successfully')).toBeVisible();
        await expect.element(newName).toHaveValue('mas.jpg');
    });

    it('do not move in a dialog that is scrolled', async () => {
        await show(ContainerDialog, { open: true, draft: ContainerDraft.create() });
        const answer = Promise.withResolvers<Response>();
        answerRequests(answer.promise);
        await page.getByRole('textbox', { name: 'Container name' }).fill('Fridge');
        const dialog = page.getByRole('dialog').element();
        dialog.scrollTop = 1000;
        const place = () => [dialog.scrollTop, dialog.scrollHeight];
        const before = place();
        expect(before[0]).toBeGreaterThan(0);

        const create = button('Create container').element() as HTMLElement;
        create.focus({ preventScroll: true });
        create.click();
        await expect.element(status).toHaveFocus();
        expect(place()).toEqual(before);
        answer.resolve(apiRefusal(503, 'writes_held'));

        await expect.element(create).toHaveFocus();
        expect(place()).toEqual(before);
    });
});
