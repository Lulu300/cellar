import { describe, expect, it } from 'vitest';
import { page } from 'vitest/browser';
import { show, toast } from '../../test/browser/render.svelte';
import { answerRequests, apiRefusal, downloads } from '../../test/browser/requests';
import BarcodePage from './+page.svelte';

const button = (name: string | RegExp) => page.getByRole('button', { name });
const prefix = page.getByRole('textbox', { name: 'Barcode prefix:' });
const downloadCsv = button('Download CSV');
const exportAll = button(/^Export all bottles/);

const automatic = { autoGeneration: true, prefix: 'CEL', startNumber: 1 };
const manual = { autoGeneration: false, prefix: '', startNumber: 1 };

const showPage = (barcodeSettings: typeof automatic, manualBarcodes = 2) =>
    show(BarcodePage as never, {
        data: {
            barcodeSettings,
            barcodeStats: { totalWithBarcode: 7, nextNumber: 42 },
            manualBarcodeStats: { totalWithBarcode: manualBarcodes },
            labelPresets: []
        }
    });

describe('the barcode page', () => {
    it('gives the codes of the saved prefix as a CSV', async () => {
        await showPage(automatic);
        await expect.element(page.getByText('CEL0000042')).toBeVisible();
        await expect.element(prefix).not.toBeInTheDocument();
        const answer = Promise.withResolvers<Response>();
        const sent = answerRequests(answer.promise);

        await page.getByLabelText('Starting number').first().fill('8');
        await page.getByLabelText('Number of barcodes').fill('2');
        await expect.element(page.getByText(/CEL0000008 to CEL0000009/)).toBeVisible();
        await downloadCsv.click();
        await expect.element(button('Generating…')).toBeDisabled();
        answer.resolve(new Response('barcode'));

        await expect.element(toast('Downloaded 2 barcodes starting from CEL0000008')).toBeVisible();
        await expect.element(downloadCsv).toBeEnabled();
        expect(downloads).toMatchObject([{ filename: 'barcodes.csv' }]);
        expect(sent).toEqual([
            {
                method: 'POST',
                url: '/api/barcode/csv',
                body: { startNumber: 8, count: 2, prefix: 'CEL' }
            }
        ]);
    });

    it('says why there is no CSV, keeps the range and gives it on a new try', async () => {
        await showPage(automatic);
        answerRequests(apiRefusal(503, 'writes_held'), 'lost', new Response('barcode'));
        const count = page.getByLabelText('Number of barcodes');
        await count.fill('2');

        await downloadCsv.click();
        await expect.element(toast(/Failed to generate CSV: A restore/)).toBeVisible();
        await downloadCsv.click();
        await expect.element(toast('Error generating CSV file')).toBeVisible();
        await expect.element(count).toHaveValue(2);
        await downloadCsv.click();

        await expect.element(toast('Downloaded 2 barcodes')).toBeVisible();
    });

    it.each([
        ['with automatic barcodes', automatic, 7, '/api/barcode/export-all'],
        ['without them', manual, 2, '/api/barcode/export-manual']
    ])('exports the bottles that have a barcode, %s', async (_case, settings, total, url) => {
        await showPage(settings);
        const answer = Promise.withResolvers<Response>();
        const sent = answerRequests('lost', apiRefusal(404, 'nothing_to_export'), answer.promise);

        await exportAll.click();
        await expect.element(toast('Error exporting bottles with barcodes')).toBeVisible();
        await exportAll.click();
        await expect.element(toast(/Failed to export bottles/)).toBeVisible();
        await exportAll.click();
        await expect.element(button('Exporting…')).toBeDisabled();
        answer.resolve(new Response('barcode'));

        await expect.element(toast(`Downloaded all ${total} bottles with a barcode`)).toBeVisible();
        await expect.element(exportAll).toBeEnabled();
        expect(downloads).toMatchObject([{ filename: 'bottles_with_barcodes.csv' }]);
        expect(sent.map((request) => request.url)).toEqual([url, url, url]);
    });

    it('has nothing to export without any barcode', async () => {
        await showPage(manual, 0);

        await expect.element(exportAll).toBeDisabled();
    });

    it('makes files for a prefix typed when automatic barcodes are off', async () => {
        await showPage(manual);
        await expect.element(page.getByText('Manual barcode mode', { exact: true })).toBeVisible();
        await expect.element(downloadCsv).not.toBeInTheDocument();
        const sent = answerRequests(new Response('barcode'), new Response('%PDF'));

        await prefix.fill('CAVE');
        await page.getByLabelText('Number of barcodes').fill('1');
        await downloadCsv.click();
        await expect.element(toast('Downloaded 1 barcode starting from CAVE000005')).toBeVisible();
        await button('Generate PDF').click();
        await expect.element(toast('Downloaded 25 labels starting from CAVE000005')).toBeVisible();

        expect(sent).toMatchObject([
            { url: '/api/barcode/csv', body: { prefix: 'CAVE' } },
            { url: '/api/barcode/pdf-labels', body: { prefix: 'CAVE' } }
        ]);
    });

    it('refuses a prefix that gives no code, and keeps the range while it is corrected', async () => {
        await showPage(manual);
        await prefix.fill('CAVE');
        await page.getByLabelText('Number of barcodes').fill('3');

        await prefix.fill('CA E');
        await expect.element(prefix).toBeInvalid();
        for (const name of ['Download CSV', 'Generate PDF']) {
            await expect.element(button(name)).toBeDisabled();
            await expect
                .element(button(name))
                .toHaveAccessibleDescription(/at most 6 letters, digits or dashes/);
        }
        // Emptied, it takes the two cards away.
        await prefix.fill('');
        await expect.element(downloadCsv).not.toBeInTheDocument();
        await prefix.fill('CAVE');

        await expect.element(page.getByLabelText('Number of barcodes')).toHaveValue(3);
        await expect.element(downloadCsv).toBeEnabled();
    });

    it.each([
        ['another prefix', 'RACK', 5, 'CAVE000005'],
        // Which leaves 4 digits: the start is past its last number.
        ['a prefix too long for the start', 'CAVE22', 50_000, 'CAVE050000']
    ])('names the codes downloaded with %s typed meanwhile', async (_case, typed, start, first) => {
        await showPage(manual);
        const answer = Promise.withResolvers<Response>();
        const sent = answerRequests(answer.promise);
        await prefix.fill('CAVE');
        await page.getByLabelText('Starting number').first().fill(String(start));
        await downloadCsv.click();
        await expect.poll(() => sent).toHaveLength(1);
        await prefix.fill(typed);
        answer.resolve(new Response('barcode'));

        await expect.element(toast(`Downloaded 25 barcodes starting from ${first}`)).toBeVisible();
        expect(downloads).toHaveLength(1);
    });
});
