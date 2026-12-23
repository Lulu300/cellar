import { beforeEach, describe, expect, it } from 'vitest';
import { page } from 'vitest/browser';
import { show, toast } from '../../../test/browser/render.svelte';
import { answerRequests, apiRefusal, downloads } from '../../../test/browser/requests';
import { LabelOptions } from './label-options.svelte.js';
import LabelPdfCard from './LabelPdfCard.svelte';

const generate = page.getByRole('button', { name: 'Generate PDF' });
const preview = page.getByText(/^Preview:/);
const field = (name: string) => page.getByLabelText(name, { exact: true });

let options: LabelOptions;
beforeEach(() => (options = new LabelOptions(() => 'WINE')));

const showCard = (prefixError?: string) =>
    show(LabelPdfCard, { presets: [], options, prefixError });

const pdf = () =>
    new Response('%PDF', {
        headers: { 'Content-Disposition': 'attachment; filename="labels-WINE.pdf"' }
    });

describe('LabelPdfCard', () => {
    it('asks for the labels described by the fields, and saves the PDF', async () => {
        await showCard();
        const answer = Promise.withResolvers<Response>();
        const sent = answerRequests(answer.promise);

        await field('Starting number').fill('12');
        await field('Count').fill('3');
        await page.getByRole('combobox', { name: 'Page format' }).click();
        await page.getByRole('option', { name: 'Letter' }).click();
        await field('Width (mm)').fill('40,5');
        await field('Height (mm)').fill('40');
        await page.getByRole('radio', { name: 'QR code' }).click();
        await page.getByRole('checkbox', { name: 'Show code value' }).click();
        await page.getByRole('checkbox', { name: 'Show label border (for preview)' }).click();
        await page.getByText('Advanced settings').click();
        await field('Top margin').fill('0');
        await expect.element(preview).toHaveTextContent('Preview: WINE000012 to WINE000014');
        await generate.click();
        await expect.element(page.getByRole('button', { name: 'Generating…' })).toBeDisabled();
        // The message is about the labels asked for, whatever the fields say now.
        await field('Count').fill('9');
        answer.resolve(pdf());

        await expect.element(toast('Downloaded 3 labels starting from WINE000012')).toBeVisible();
        expect(downloads).toMatchObject([{ filename: 'labels-WINE.pdf' }]);
        await expect.element(generate).toBeEnabled();
        expect(sent).toEqual([
            {
                method: 'POST',
                url: '/api/barcode/pdf-labels',
                body: {
                    pageFormat: 'Letter',
                    labelWidth: 40.5,
                    labelHeight: 40,
                    marginTop: 0,
                    marginLeft: 10,
                    marginBottom: 10,
                    marginRight: 10,
                    labelPadding: 2,
                    horizontalSpacing: 2,
                    verticalSpacing: 2,
                    codeType: 'qrcode',
                    showCodeValue: false,
                    showBorder: true,
                    startNumber: 12,
                    count: 3,
                    prefix: 'WINE'
                }
            }
        ]);
    });

    it('says why there is no PDF, and makes it on a new try', async () => {
        await showCard();
        answerRequests(apiRefusal(422, 'label_too_small'), 'lost', new Response('%PDF'));

        await generate.click();
        await expect
            .element(toast('Failed to generate PDF: The labels are too small for their code.'))
            .toBeVisible();
        await generate.click();
        await expect.element(toast('Error generating PDF labels')).toBeVisible();
        expect(downloads).toEqual([]);
        await generate.click();

        await expect.element(toast('Downloaded 25 labels')).toBeVisible();
        expect(downloads).toMatchObject([{ filename: 'barcode-labels.pdf' }]);
    });

    it('tells what prevents the printing from what only makes it worse', async () => {
        await showCard();
        await expect.element(page.getByText('Configuration warnings')).toBeVisible();
        await expect.element(generate).toBeEnabled();

        await field('Height (mm)').fill('12');

        await expect.element(page.getByText('Configuration errors')).toBeVisible();
        await expect
            .element(page.getByText(/Barcode height 3 ?mm is below minimum/).first())
            .toBeVisible();
        await expect.element(generate).toBeDisabled();
    });

    it('opens the advanced settings on a value that it refuses', async () => {
        await showCard();
        await expect.element(field('Label padding')).not.toBeVisible();

        options.layout.labelPadding = -1;

        await expect.element(field('Label padding')).toBeVisible();
        await expect.element(field('Label padding')).toBeInvalid();
        await expect.element(generate).toBeDisabled();
    });

    it('names the prefix as the reason when it gives no code', async () => {
        await showCard('Bad prefix');

        await expect.element(generate).toBeDisabled();
        await expect.element(generate).toHaveAccessibleDescription('Bad prefix');
        await expect.element(preview).not.toBeInTheDocument();
    });
});
