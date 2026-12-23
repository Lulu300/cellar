import { describe, expect, it } from 'vitest';
import { page } from 'vitest/browser';
import { ADMIN_BACKUPS, CELLAR } from '#lib/shared/dependencies.js';
import type { BackupFileDTO, CsvImportDTO } from '#lib/shared/dto.js';
import { chooseFiles } from '../../../test/browser/files';
import { show, toast } from '../../../test/browser/render.svelte';
import { answerRequests, apiRefusal, downloads } from '../../../test/browser/requests';
import { navigation, page as appPage } from '../../../test/browser/sveltekit.svelte';
import BackupsPage from './+page.svelte';

const file = (filename: string, type: string): BackupFileDTO => ({
    filename,
    size: 2048,
    created: new Date('2026-12-01T10:00:00Z'),
    type,
    isDatabase: !type.includes('export'),
    isAutomatic: type.startsWith('automatic'),
    isExport: type.includes('export'),
    isZip: true
});
const manualBackup = file('cellar-backup-mine.zip', 'manual-backup');
const manualExport = file('cellar-export-mine.zip', 'manual-export');
const nightlyBackup = file('cellar-backup-auto.zip', 'automatic-backup-internal');

/** The backup that the server makes before it replaces the data. */
const before = 'cellar-backup-pre-reset.zip';
const beforeUrl = `/api/admin/download-backup?filename=${before}`;

const showPage = (data = {}) =>
    show(BackupsPage, {
        params: {},
        form: null,
        data: {
            ...appPage.data,
            requiresSession: true,
            upgrade: { actions: [], prerequisite: null },
            backups: [manualBackup, manualExport, nightlyBackup],
            backupSettings: {
                autoBackupEnabled: false,
                autoBackupInterval: 24,
                autoBackupKeepCount: 7,
                lastAutoBackup: '',
                autoBackupMode: 'internal' as const,
                autoExportIncludeImages: false,
                hasBackupToken: false
            },
            barcodeAutoGeneration: true,
            csvTables: [
                { table: 'regions' as const, priority: 2, columns: [] },
                { table: 'wineBottles' as const, priority: 5, columns: [] }
            ],
            ...data
        }
    });

const button = (name: string) => page.getByRole('button', { name, exact: true });
const rowOf = ({ filename }: BackupFileDTO) =>
    page.getByRole('listitem').filter({ hasText: filename });

describe('the wipe', () => {
    const dialog = page.getByRole('dialog', { name: '⚠️ Complete database wipe' });
    const wipe = dialog.getByRole('button', { name: 'Wipe all data' });

    it('deletes nothing until it is confirmed', async () => {
        await showPage();

        await button('Wipe all data').click();
        await dialog.getByRole('button', { name: 'Cancel' }).click();

        await expect.element(dialog).not.toBeInTheDocument();
        await expect.element(button('Wipe all data')).toBeEnabled();
    });

    it('saves the backup made first, then shows the empty cellar', async () => {
        await showPage();
        const answer = Promise.withResolvers<Response>();
        const sent = answerRequests(answer.promise, new Response('the backup'));

        await button('Wipe all data').click();
        await wipe.click();
        await expect.element(dialog.getByRole('button', { name: /^Wiping/ })).toBeDisabled();
        expect(navigation.invalidateAll).not.toHaveBeenCalled();
        answer.resolve(Response.json({ success: true, backup: before }));

        await expect.element(toast(/All the data was deleted/)).toBeVisible();
        await expect.element(dialog).not.toBeInTheDocument();
        await expect.poll(() => navigation.invalidateAll).toHaveBeenCalledOnce();
        expect(sent).toEqual([
            { method: 'POST', url: '/api/admin/wipe-database', body: undefined },
            { method: 'GET', url: beforeUrl, body: undefined }
        ]);
        expect(downloads).toEqual([{ url: beforeUrl, filename: before }]);
        await expect.element(button('Wipe all data')).toBeEnabled();
    });

    it('says why it failed, and can be tried again', async () => {
        await showPage();
        answerRequests('lost', apiRefusal(503, 'writes_held'));

        await button('Wipe all data').click();
        await wipe.click();
        await expect.element(toast(/Failed to wipe database: The server could not/)).toBeVisible();
        await wipe.click();

        await expect.element(toast(/A restore, an import or a wipe is in progress/)).toBeVisible();
        await expect.element(wipe).toBeEnabled();
        expect(navigation.invalidateAll).not.toHaveBeenCalled();
    });

    it('leaves every other operation waiting once its dialog is closed', async () => {
        await showPage();
        const answer = Promise.withResolvers<Response>();
        answerRequests(answer.promise);

        await button('Wipe all data').click();
        await wipe.click();
        await dialog.getByRole('button', { name: 'Cancel' }).click();

        await expect.element(button('Wiping database…')).toBeDisabled();
        for (const name of ['Full backup', 'Full export', 'CSV import', 'Restore .zip']) {
            await expect.element(button(name)).toBeDisabled();
        }
        const row = rowOf(manualBackup);
        await expect.element(row.getByRole('button', { name: /^Restore/ })).toBeDisabled();
        await expect.element(row.getByRole('button', { name: /^Delete/ })).toBeDisabled();
        await expect.element(row.getByRole('button', { name: /^Download/ })).toBeEnabled();
        answer.resolve(apiRefusal(500, 'internal_error'));
        await expect.element(button('Full backup')).toBeEnabled();
    });
});

describe('the restore and the import', () => {
    const restoreDialog = page.getByRole('dialog', { name: 'Database restore' });
    const importDialog = page.getByRole('dialog', { name: 'Import from export' });
    const restore = restoreDialog.getByRole('button', { name: 'Restore database' });

    it('sends the file chosen as a zip, once it is confirmed', async () => {
        await showPage();
        const answer = Promise.withResolvers<Response>();
        const sent = answerRequests(answer.promise, new Response('the backup'));

        // The type that Windows gives to a zip
        const zip = new File(['zipped'], 'OLD.ZIP', { type: 'application/x-zip-compressed' });
        await chooseFiles(button('Restore .zip'), zip);
        await expect.element(restoreDialog).toMatchTextContent('OLD.ZIP');
        expect(sent).toEqual([]);
        await restore.click();
        await expect
            .element(restoreDialog.getByRole('button', { name: 'Restoring…' }))
            .toBeDisabled();
        answer.resolve(Response.json({ success: true, backup: before, imagesCopyFailed: false }));

        await expect.element(toast('Database restored.')).toBeVisible();
        await expect.element(restoreDialog).not.toBeInTheDocument();
        await expect.poll(() => navigation.invalidateAll).toHaveBeenCalledOnce();
        expect(sent[0]).toMatchObject({ method: 'POST', url: '/api/admin/restore' });
        const body = sent[0].body as Blob;
        expect([body.type, await body.text()]).toEqual(['application/zip', 'zipped']);
        expect(downloads).toEqual([{ url: beforeUrl, filename: before }]);
    });

    it('opens no dialog for a file that is not a zip', async () => {
        await showPage();
        const database = new File(['database'], 'cellar.db');

        await chooseFiles(button('Restore .zip'), database);
        await expect.element(toast(/upload a .zip backup file/)).toBeVisible();
        await chooseFiles(button('Import from export'), database);
        await expect.element(toast(/upload a .zip export file/)).toBeVisible();

        await expect.element(page.getByRole('dialog')).not.toBeInTheDocument();
    });

    it('says why a restore failed, and keeps the file to try again', async () => {
        await showPage();
        const versions = { backupVersion: '9.0.0', currentVersion: '1.14.0' };
        const refusal = { kind: 'newer', ...versions };
        const sent = answerRequests('lost', apiRefusal(409, 'backup_refused', refusal));

        await rowOf(nightlyBackup)
            .getByRole('button', { name: /^Restore/ })
            .click();
        await restore.click();
        await expect.element(toast(/Failed to restore database: The server/)).toBeVisible();
        await restore.click();

        await expect.element(toast(/comes from Cellar 9.0.0, newer than this/)).toBeVisible();
        await expect.element(restoreDialog).toMatchTextContent(nightlyBackup.filename);
        await expect.element(restore).toBeEnabled();
        const request = {
            method: 'POST',
            url: '/api/admin/restore',
            body: { filename: nightlyBackup.filename }
        };
        expect(sent).toEqual([request, request]);
        expect(navigation.invalidateAll).not.toHaveBeenCalled();
    });

    it('warns that the images of a restored backup could not be copied', async () => {
        await showPage();
        const restored = { success: true, backup: before, imagesCopyFailed: true };
        answerRequests(Response.json(restored), new Response('the backup'));

        await rowOf(manualBackup)
            .getByRole('button', { name: /^Restore/ })
            .click();
        await restore.click();

        await expect.element(toast('Database restored.')).toBeVisible();
        await expect.element(toast(/The database was restored, but the images/)).toBeVisible();
    });

    it('imports an export of the list, and tells its records and the images missing', async () => {
        await showPage();
        const imported = { success: true, recordCount: 12, backup: before, imagesCopyFailed: true };
        const sent = answerRequests(
            apiRefusal(422, 'export_refused', { rule: 'duplicate_barcode', reason: '' }),
            Response.json(imported),
            new Response('the backup')
        );
        const confirm = importDialog.getByRole('button', { name: 'Import data' });

        await rowOf(manualExport)
            .getByRole('button', { name: /^Import data/ })
            .click();
        await confirm.click();
        await expect
            .element(toast(/Failed to import the export: .* two bottles have the same barcode/))
            .toBeVisible();
        await confirm.click();

        await expect.element(toast('Import done: 12 records imported.')).toBeVisible();
        await expect.element(toast(/The data was imported, but its images/)).toBeVisible();
        await expect.element(importDialog).not.toBeInTheDocument();
        const request = {
            method: 'POST',
            url: '/api/admin/import-json',
            body: { filename: manualExport.filename }
        };
        expect(sent.slice(0, 2)).toEqual([request, request]);
        await expect.poll(() => downloads).toEqual([{ url: beforeUrl, filename: before }]);
    });

    it('imports an export chosen on the computer', async () => {
        await showPage();
        const sent = answerRequests(
            Response.json({ success: true, recordCount: 1, backup: before }),
            new Response('the backup')
        );

        await chooseFiles(button('Import from export'), new File(['zipped'], 'export.zip'));
        await expect.element(importDialog).toMatchTextContent('export.zip');
        await importDialog.getByRole('button', { name: 'Import data' }).click();

        await expect.element(toast('Import done: 1 record imported.')).toBeVisible();
        expect(sent[0].url).toBe('/api/admin/import-json');
        expect(await (sent[0].body as Blob).text()).toBe('zipped');
    });

    it('replaces nothing when the dialog is cancelled', async () => {
        await showPage();

        await rowOf(manualBackup)
            .getByRole('button', { name: /^Restore/ })
            .click();
        await restoreDialog.getByRole('button', { name: 'Cancel' }).click();

        await expect.element(restoreDialog).not.toBeInTheDocument();
    });
});

describe('a new backup', () => {
    const dialog = page.getByRole('dialog', { name: 'Full backup' });
    const name = dialog.getByRole('textbox', { name: 'Custom filename (optional)' });
    const create = dialog.getByRole('button', { name: 'Create backup' });

    it('keeps the name typed when it fails, then lists the backup', async () => {
        await showPage();
        const answer = Promise.withResolvers<Response>();
        const sent = answerRequests(
            'lost',
            apiRefusal(422, 'invalid_file_name', { kind: 'reserved' }),
            answer.promise
        );

        await button('Full backup').click();
        await name.fill(' before Christmas ');
        await create.click();
        await expect.element(toast(/Failed to create full backup: The server/)).toBeVisible();
        await create.click();
        await expect.element(toast(/choose another name/)).toBeVisible();
        await expect.element(name).toHaveValue(' before Christmas ');
        expect(navigation.invalidate).not.toHaveBeenCalled();
        await create.click();
        await expect.element(dialog.getByRole('button', { name: 'Creating…' })).toBeDisabled();
        answer.resolve(Response.json({ success: true, restorable: true }, { status: 201 }));

        await expect.element(toast('Full backup created')).toBeVisible();
        await expect.element(dialog).not.toBeInTheDocument();
        await expect.poll(() => navigation.invalidate).toHaveBeenCalledWith(ADMIN_BACKUPS);
        expect(sent[2]).toEqual({
            method: 'POST',
            url: '/api/admin/create-backup',
            body: { name: 'before Christmas' }
        });
        await expect.element(toast(/larger than a restore/)).not.toBeInTheDocument();
        // The next one does not take its name.
        await button('Full backup').click();
        await expect.element(name).toHaveValue('');
    });

    it('is named by the server without a name, and warns when it is too large to restore', async () => {
        await showPage();
        const sent = answerRequests(
            Response.json({ success: true, restorable: false }, { status: 201 })
        );

        await button('Full backup').click();
        await create.click();

        await expect.element(toast(/This backup is larger than a restore/)).toBeVisible();
        expect(sent[0].body).toEqual({});
    });
});

it('creates an export, and warns when it is too large to import', async () => {
    await showPage();
    const sent = answerRequests(
        'lost',
        Response.json({ success: true, recordCount: 12, restorable: false }, { status: 201 })
    );
    const dialog = page.getByRole('dialog', { name: 'Full export' });

    await button('Full export').click();
    await dialog.getByRole('textbox').fill('move');
    await dialog.getByRole('button', { name: 'Create export' }).click();
    await expect.element(toast(/Failed to create full export: The server/)).toBeVisible();
    await dialog.getByRole('button', { name: 'Create export' }).click();

    await expect.element(toast('Full export created (12 records)')).toBeVisible();
    await expect.element(toast(/This export is larger than an import/)).toBeVisible();
    await expect.element(dialog).not.toBeInTheDocument();
    expect(sent[1]).toEqual({
        method: 'POST',
        url: '/api/admin/create-export',
        body: { name: 'move' }
    });
    await expect.poll(() => navigation.invalidate).toHaveBeenCalledWith(ADMIN_BACKUPS);
});

describe('the lists', () => {
    const question = page.getByRole('dialog', { name: 'Confirm' });

    it('keeps the automatic files apart from the manual ones', async () => {
        await showPage({ backups: [manualBackup, nightlyBackup] });

        const titles = page.getByRole('heading', { name: /^(Automatic|Manual) backups/ });
        await expect.element(titles.first()).toHaveTextContent('Automatic backups and exports 1');
        await expect.element(titles.last()).toHaveTextContent('Manual backups and exports 1');
        const files = page.getByRole('listitem');
        await expect.element(files.first()).toMatchTextContent(nightlyBackup.filename);
        await expect.element(files.last()).toMatchTextContent(manualBackup.filename);
    });

    it('says when there is no file, and reads the files again', async () => {
        await showPage({ backups: [] });

        await expect.element(page.getByText(/^No automatic backups yet/)).toBeVisible();
        await expect.element(page.getByText(/^No manual backups yet/)).toBeVisible();
        await button('Refresh').click();

        await expect.poll(() => navigation.invalidate).toHaveBeenCalledWith(ADMIN_BACKUPS);
    });

    it('deletes a file once it is confirmed, and says why it cannot', async () => {
        await showPage();
        const sent = answerRequests(
            'lost',
            apiRefusal(404, 'not_found'),
            new Response(null, { status: 204 })
        );
        const remove = rowOf(manualExport).getByRole('button', { name: 'Delete export' });

        await remove.click();
        await expect.element(question).toMatchTextContent(manualExport.filename);
        await question.getByRole('button', { name: 'Cancel' }).click();
        await expect.element(question).not.toBeInTheDocument();
        expect(sent).toEqual([]);
        for (const outcome of [
            /Failed to delete export: The server could not be reached/,
            /Failed to delete export: This item no longer exists/
        ]) {
            await remove.click();
            await question.getByRole('button', { name: 'Delete' }).click();
            await expect.element(toast(outcome)).toBeVisible();
        }
        expect(navigation.invalidate).not.toHaveBeenCalled();
        await remove.click();
        await question.getByRole('button', { name: 'Delete' }).click();

        await expect.element(toast('Export deleted')).toBeVisible();
        await expect.poll(() => navigation.invalidate).toHaveBeenCalledWith(ADMIN_BACKUPS);
        expect(sent[2]).toEqual({
            method: 'DELETE',
            url: '/api/admin/delete-backup',
            body: { filename: manualExport.filename }
        });
    });

    it('downloads the file of the row', async () => {
        await showPage();
        const sent = answerRequests(new Response('the backup'));

        await rowOf(nightlyBackup).getByRole('button', { name: 'Download backup' }).click();

        const url = `/api/admin/download-backup?filename=${nightlyBackup.filename}`;
        await expect.poll(() => downloads).toEqual([{ url, filename: nightlyBackup.filename }]);
        expect(sent).toHaveLength(1);
    });
});

describe('the CSV import', () => {
    const question = page.getByRole('dialog', { name: 'Barcodes of the imported bottles' });
    const review = page.getByRole('dialog', { name: 'Review the import' });
    const report = (dryRun: boolean): CsvImportDTO => ({
        success: true,
        dryRun,
        message: '',
        results: [],
        summary: {
            totalImported: 1,
            totalSkipped: 0,
            totalFailed: 0,
            totalIgnored: 0,
            filesProcessed: 1
        },
        review: { open: false, issues: [], unlisted: 0, names: {}, wines: [] }
    });

    async function chooseCsv(name: string, delimiter = ',') {
        await button('CSV import').click();
        const dialog = page.getByRole('dialog', { name: 'CSV import' });
        await chooseFiles(
            dialog.getByRole('button', { name: 'Select CSV files' }),
            new File(['name\n'], name)
        );
        if (delimiter !== ',') {
            await dialog.getByRole('combobox', { name: 'Delimiter' }).click();
            await page.getByRole('option', { name: delimiter }).click();
        }
        await dialog.getByRole('button', { name: 'Check the file' }).click();
    }

    it('asks first what to do with the barcodes of bottles, then reloads the cellar', async () => {
        await showPage();
        const sent = answerRequests(Response.json(report(true)), Response.json(report(false)));

        await chooseCsv('2026-winebottles.csv', ';');
        await expect.element(question).toBeVisible();
        expect(sent).toEqual([]);
        await question.getByRole('radio', { name: /^Override all barcodes/ }).click();
        await question.getByRole('button', { name: 'Continue' }).click();
        await review.getByRole('button', { name: 'Import', exact: true }).click();

        await expect.poll(() => navigation.invalidate).toHaveBeenCalledWith(CELLAR);
        expect(navigation.invalidate).toHaveBeenCalledWith(ADMIN_BACKUPS);
        const forms = sent.map(({ body }) => body as FormData);
        expect(forms.map((form) => form.get('overrideAllBarcodes'))).toEqual(['true', 'true']);
        expect(forms.map((form) => form.get('delimiter'))).toEqual([';', ';']);
        expect(forms.map((form) => (form.get('files') as File).name)).toEqual([
            '2026-winebottles.csv',
            '2026-winebottles.csv'
        ]);
    });

    it('keeps the barcodes of the file by default, and checks nothing once cancelled', async () => {
        await showPage();

        await chooseCsv('wineBottles.csv');
        await question.getByRole('button', { name: 'Cancel' }).click();
        await expect.element(question).not.toBeInTheDocument();
        const sent = answerRequests(Response.json(report(true)));
        await chooseCsv('wineBottles.csv');
        await question.getByRole('button', { name: 'Continue' }).click();

        await expect.element(review.getByRole('button', { name: 'Import' })).toBeEnabled();
        expect((sent[0].body as FormData).get('overrideAllBarcodes')).toBe('false');
    });

    it.each([
        ['without bottles', 'regions.csv', true],
        ['of bottles, their barcodes being typed', 'wineBottles.csv', false]
    ])('goes straight to the review of files %s', async (_files, name, barcodeAutoGeneration) => {
        await showPage({ barcodeAutoGeneration });
        const sent = answerRequests(Response.json(report(true)));

        await chooseCsv(name);

        await expect.element(review.getByRole('button', { name: 'Import' })).toBeEnabled();
        await expect.element(question).not.toBeInTheDocument();
        expect((sent[0].body as FormData).get('overrideAllBarcodes')).toBe('false');
    });
});
