import { describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { chooseFiles } from '../../../../test/browser/files';
import { show, toast } from '../../../../test/browser/render.svelte';
import CsvImportDialog from './CsvImportDialog.svelte';

const dialog = page.getByRole('dialog', { name: 'CSV import' });
const select = dialog.getByRole('button', { name: 'Select CSV files' });
const check = dialog.getByRole('button', { name: /^Check the/ });
const csv = (name: string) => new File(['name\n'], name);

async function showDialog() {
    const onConfirm = vi.fn();
    const props = await show(CsvImportDialog, {
        open: true,
        tables: [
            {
                table: 'regions',
                priority: 2,
                columns: [
                    { name: 'name', required: true },
                    { name: 'countryName', required: false }
                ]
            },
            {
                table: 'wineDefinitions',
                priority: 4,
                columns: [{ name: 'vintage', required: false }]
            }
        ],
        onConfirm
    });
    return { props, onConfirm };
}

describe('CsvImportDialog', () => {
    it('hands over the files left in the list with their delimiter, then forgets them', async () => {
        const { props, onConfirm } = await showDialog();

        await expect.element(check).toBeDisabled();
        await expect.element(check).toHaveAccessibleDescription(/^Choose at least one CSV file/);
        await chooseFiles(select, csv('regions.csv'), csv('WINES.CSV'));
        await dialog.getByRole('button', { name: 'Remove regions.csv' }).click();
        await expect.element(dialog.getByText('Selected files (1)')).toBeVisible();
        await dialog.getByRole('combobox', { name: 'Delimiter' }).click();
        await page.getByRole('option', { name: 'Tab' }).click();
        await check.click();

        await expect.element(dialog).not.toBeInTheDocument();
        expect(onConfirm).toHaveBeenCalledOnce();
        const [files, delimiter] = onConfirm.mock.calls[0];
        expect(files.map(({ name }: File) => name)).toEqual(['WINES.CSV']);
        expect(delimiter).toBe('\t');
        props.open = true;
        await expect.element(check).toBeDisabled();
    });

    it('refuses every file when one is not CSV, and names it', async () => {
        await showDialog();

        await chooseFiles(select, csv('regions.csv'), csv('cellar.xlsx'));

        await expect.element(toast('Only CSV files are supported: cellar.xlsx')).toBeVisible();
        await expect.element(check).toBeDisabled();
    });

    it('has nothing left to check once the last file is removed', async () => {
        await showDialog();

        await chooseFiles(select, csv('regions.csv'));
        await expect.element(check).toBeEnabled();
        await dialog.getByRole('button', { name: 'Remove regions.csv' }).click();

        await expect.element(check).toBeDisabled();
    });

    it('tells the columns of each file, and which ones it can lack', async () => {
        await showDialog();

        await dialog.getByRole('button', { name: /CSV file format guide/ }).click();

        await expect.element(dialog.getByTitle('Required field')).toHaveTextContent('name');
        await expect
            .element(dialog.getByTitle('Optional field').first())
            .toHaveTextContent('countryName?');
        await expect.element(dialog).toMatchTextContent('2024-wineDefinitions.csv');
        await expect.element(dialog).toMatchTextContent(/A wine already in the cellar/);
    });
});
