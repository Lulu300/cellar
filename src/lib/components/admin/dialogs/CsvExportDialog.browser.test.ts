import { describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { show, toast } from '../../../../test/browser/render.svelte';
import { answerRequests, apiRefusal, downloads } from '../../../../test/browser/requests';
import CsvExportDialog from './CsvExportDialog.svelte';

const dialog = page.getByRole('dialog', { name: 'CSV export' });
const table = (name: string) => dialog.getByRole('checkbox', { name, exact: true });
const prefix = dialog.getByRole('textbox', { name: 'Custom filename (optional)' });
const exportFiles = dialog.getByRole('button', { name: 'Export CSV files' });

describe('CsvExportDialog', () => {
    it('saves a file for each table ticked, then starts afresh', async () => {
        const props = await show(CsvExportDialog, { open: true });
        const saved = vi.spyOn(URL, 'createObjectURL');
        const answer = Promise.withResolvers<Response>();
        const sent = answerRequests(answer.promise);

        await table('Countries').click();
        await table('Regions').click();
        await table('Origins').click();
        await table('Origins').click();
        await prefix.fill(' winter ');
        await dialog.getByRole('combobox', { name: 'Delimiter' }).click();
        await page.getByRole('option', { name: ';' }).click();
        await exportFiles.click();
        await expect.element(dialog.getByRole('button', { name: 'Loading…' })).toBeDisabled();
        answer.resolve(
            Response.json({
                files: [
                    { filename: 'winter-countries.csv', csv: 'name\nFrance\n' },
                    { filename: 'winter-regions.csv', csv: 'name;countryName\n' }
                ],
                totalRecords: 1
            })
        );

        await expect.element(toast('CSV export done: 1 record exported in 2 files.')).toBeVisible();
        expect(sent).toEqual([
            {
                method: 'POST',
                url: '/api/admin/export-csv',
                body: { tables: ['countries', 'regions'], customName: 'winter', delimiter: ';' }
            }
        ]);
        expect(downloads.map(({ filename }) => filename)).toEqual([
            'winter-countries.csv',
            'winter-regions.csv'
        ]);
        const files = saved.mock.calls.map(([blob]) => (blob as Blob).text());
        expect(await Promise.all(files)).toEqual(['name\nFrance\n', 'name;countryName\n']);
        await expect.element(dialog).not.toBeInTheDocument();
        props.open = true;
        await expect.element(table('Countries')).not.toBeChecked();
        await expect.element(prefix).toHaveValue('');
    });

    it('asks for a table before it sends anything', async () => {
        await show(CsvExportDialog, { open: true });

        await dialog.getByRole('button', { name: 'Select all' }).click();
        await expect.element(table('Wine bottles')).toBeChecked();
        await dialog.getByRole('button', { name: 'Select none' }).click();
        await expect.element(table('Wine bottles')).not.toBeChecked();
        await exportFiles.click();

        await expect
            .element(dialog.getByRole('alert'))
            .toHaveTextContent('Select at least one table to export.');
    });

    it('keeps the choices when it fails, and can be tried again', async () => {
        await show(CsvExportDialog, { open: true });
        answerRequests('lost', apiRefusal(409, 'nothing_to_export'));

        await table('Countries').click();
        await prefix.fill('winter');
        await exportFiles.click();
        await expect
            .element(dialog.getByRole('alert'))
            .toMatchTextContent('The server could not be reached');
        await exportFiles.click();

        await expect
            .element(dialog.getByRole('alert'))
            .toHaveTextContent('There is nothing to export.');
        await expect.element(table('Countries')).toBeChecked();
        await expect.element(prefix).toHaveValue('winter');
        await expect.element(exportFiles).toBeEnabled();
        expect(downloads).toEqual([]);
    });

    it.each([
        [
            'refusal',
            apiRefusal(409, 'nothing_to_export'),
            'CSV export: There is nothing to export.'
        ],
        ['success', Response.json({ files: [], totalRecords: 0 }), /^\s*CSV export done: 0 records/]
    ])(
        'tells a %s that comes once closed, and leaves the dialog opened since',
        async (_, late, told) => {
            const props = await show(CsvExportDialog, { open: true });
            const answer = Promise.withResolvers<Response>();
            answerRequests(answer.promise);

            await table('Countries').click();
            await exportFiles.click();
            await dialog.getByRole('button', { name: 'Cancel' }).click();
            await expect.element(dialog).not.toBeInTheDocument();
            props.open = true;
            await table('Regions').click();
            await prefix.fill('winter');
            answer.resolve(late);

            await expect.element(toast(told)).toBeVisible();
            await expect.element(exportFiles).toBeEnabled();
            await expect.element(table('Regions')).toBeChecked();
            await expect.element(prefix).toHaveValue('winter');
            expect(props.open).toBe(true);
            await expect.element(dialog.getByRole('alert')).not.toBeInTheDocument();
        }
    );
});
