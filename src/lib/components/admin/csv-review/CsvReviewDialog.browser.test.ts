import { describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { csvRowKey } from '#lib/shared/csv-import.js';
import type { CsvImportDTO, CsvIssueDTO } from '#lib/shared/dto.js';
import { toasts } from '#lib/stores/toast.svelte.js';
import { removeShown, show, toast } from '../../../../test/browser/render.svelte';
import { answerRequests, apiRefusal, downloads } from '../../../../test/browser/requests';
import CsvReviewDialog from './CsvReviewDialog.svelte';

const dialog = page.getByRole('dialog', { name: 'Review the import' });
const done = page.getByRole('dialog', { name: 'Import finished' });
const importRows = dialog.getByRole('button', { name: 'Import', exact: true });
const tab = (name: string | RegExp) => page.getByRole('tab', { name });

const vintage: CsvIssueDTO = {
    key: 'vintage',
    kind: 'cell',
    table: 'wineBottles',
    column: 'vintage',
    value: '2O21',
    problem: { code: 'invalid', column: 'vintage' },
    open: true,
    count: 1,
    rows: [{ file: 'wineBottles.csv', row: 1 }],
    sample: {}
};

type FileReport = CsvImportDTO['results'][number];

/** What the server answers to a check, or an import, of one file of bottles. */
function reportOf(issues: CsvIssueDTO[] = [], file: Partial<FileReport> = {}, unlisted = 0) {
    const open = issues.filter((issue) => issue.open).length;
    const result: FileReport = {
        table: 'wineBottles',
        file: 'wineBottles.csv',
        columns: ['wineName', 'vintage'],
        totalRows: 4,
        successfulImports: 2,
        skippedImports: file.skipped?.length ?? 0,
        failedImports: open,
        ignoredImports: file.ignored?.length ?? 0,
        errors: [],
        skipped: [],
        ignored: [],
        ...file
    };
    const report: CsvImportDTO = {
        success: true,
        dryRun: true,
        message: '',
        results: [result],
        summary: {
            totalImported: result.successfulImports,
            totalSkipped: result.skippedImports,
            totalFailed: open,
            totalIgnored: result.ignoredImports,
            filesProcessed: 1
        },
        review: { open: open > 0, issues, unlisted, names: {}, wines: [] }
    };
    return report;
}
type Report = Parameters<typeof reportOf>;
const answerWith = (...report: Report) => Response.json(reportOf(...report));
const importedWith = (...report: Report) =>
    Response.json({ ...reportOf(...report), dryRun: false });

async function review() {
    const onImported = vi.fn(async () => {});
    const props = await show(CsvReviewDialog, {
        open: true,
        request: {
            files: [new File(['wineName;vintage\n'], 'wineBottles.csv')],
            delimiter: ';',
            overrideAllBarcodes: false
        },
        onImported
    });
    return { onImported, props };
}

/** What each request asked for: a check or an import, and with which answers. */
const asked = (sent: { body: unknown }[]) =>
    sent.map(({ body }) => {
        const form = body as FormData;
        return {
            dryRun: form.get('dryRun') === 'true',
            choices: JSON.parse(form.get('choices') as string)
        };
    });

describe('CsvReviewDialog', () => {
    it('imports only once asked to the files that have nothing to settle', async () => {
        const answer = Promise.withResolvers<Response>();
        const sent = answerRequests(answerWith(), answer.promise);
        const { onImported, props } = await review();

        await expect.element(tab('2 Ready to import')).toHaveAttribute('aria-selected', 'true');
        await expect.element(dialog).toMatchTextContent('Wine bottles (wineBottles.csv): 2 rows');
        await expect.element(dialog).toMatchTextContent('Every row is settled');
        expect(asked(sent)).toEqual([{ dryRun: true, choices: {} }]);
        await importRows.click();
        await expect.element(importRows).toBeDisabled();
        expect(onImported).not.toHaveBeenCalled();
        answer.resolve(importedWith());

        await expect.element(done).toBeVisible();
        await expect.element(tab('2 Imported')).toHaveAttribute('aria-selected', 'true');
        await expect.element(tab(/To settle/)).not.toBeInTheDocument();
        await expect.element(done).toMatchTextContent('Next step: Import your images!');
        expect(onImported).toHaveBeenCalledOnce();
        expect(asked(sent)[1]).toEqual({ dryRun: false, choices: {} });
        const form = sent[1].body as FormData;
        expect([form.get('delimiter'), form.get('overrideAllBarcodes')]).toEqual([';', 'false']);
        await done.getByRole('button', { name: 'Close' }).first().click();
        await expect.element(done).not.toBeInTheDocument();
        expect(props.open).toBe(false);
    });

    it('imports with the answers, checked first, and gives back the rows ignored', async () => {
        const ignored = [{ row: 1, key: 'vintage', values: ['Clos du Test', '2O21'] }];
        const settled = { ...vintage, open: false };
        const sent = answerRequests(
            answerWith([vintage]),
            answerWith([settled], { ignored }),
            importedWith([settled], { ignored })
        );
        const saved = vi.spyOn(URL, 'createObjectURL');
        await review();

        await expect.element(dialog).toMatchTextContent('1 problem left to settle');
        await expect.element(importRows).toBeDisabled();
        await page.getByRole('radio', { name: 'Ignore this row' }).click();
        await importRows.click();

        await expect.element(tab('1 Ignored')).toHaveAttribute('aria-selected', 'true');
        await expect.element(done).toMatchTextContent('Row 1: vintage "2O21"');
        const choices = { vintage: { action: 'ignore' } };
        expect(asked(sent).slice(1)).toEqual([
            { dryRun: true, choices },
            { dryRun: false, choices }
        ]);
        await done.getByRole('button', { name: 'Download the ignored rows' }).click();
        expect(downloads).toMatchObject([{ filename: 'wineBottles-ignored.csv' }]);
        expect(await (saved.mock.calls[0][0] as Blob).text()).toMatch(/^wineName;vintage;reason\n/);
    });

    it('shows the answers of earlier imports before it imports with them', async () => {
        const suggestion = { action: 'set', value: '2021' } as const;
        const sent = answerRequests(
            answerWith([{ ...vintage, suggestion }]),
            answerWith([{ ...vintage, suggestion, open: false }])
        );
        await review();

        await expect.element(page.getByText('Pre-filled from your previous imports')).toBeVisible();
        await expect.element(importRows).toBeEnabled();
        await expect.element(tab(/To settle/)).toHaveAttribute('aria-selected', 'true');
        expect(asked(sent)[1]).toEqual({ dryRun: true, choices: { vintage: suggestion } });
    });

    it('shows the rows to settle again when the cellar has changed since the check', async () => {
        const left = { ...reportOf([vintage]), success: false, dryRun: false };
        answerRequests(answerWith(), apiRefusal(409, 'rows_to_settle', left));
        const { onImported } = await review();

        await importRows.click();

        await expect
            .element(dialog.getByRole('alert'))
            .toMatchTextContent('Nothing was imported: some rows are still to settle.');
        await expect.element(tab('1 To settle')).toHaveAttribute('aria-selected', 'true');
        await expect.element(page.getByRole('heading', { name: 'vintage "2O21"' })).toBeVisible();
        await expect.element(importRows).toBeDisabled();
        expect(onImported).not.toHaveBeenCalled();
    });

    it('keeps the answers when the network is lost, and imports with them later', async () => {
        const settled = { ...vintage, open: false };
        const sent = answerRequests(
            answerWith([vintage]),
            answerWith([settled]),
            'lost',
            importedWith([settled])
        );
        const { onImported } = await review();

        await page.getByRole('radio', { name: 'Leave blank' }).click();
        await importRows.click();
        await expect
            .element(dialog.getByRole('alert'))
            .toMatchTextContent('The server could not be reached');
        expect(onImported).not.toHaveBeenCalled();
        await expect.element(page.getByRole('radio', { name: 'Leave blank' })).toBeChecked();
        await importRows.click();

        await expect.element(done).toBeVisible();
        const choices = { vintage: { action: 'set', value: '' } };
        expect(asked(sent).slice(2)).toEqual([
            { dryRun: false, choices },
            { dryRun: false, choices }
        ]);
    });

    it('marks a bottle that the cellar has already to be imported anyway, or not', async () => {
        const skipped = [{ row: 4, reason: { code: 'same_barcode', barcode: 'W-12' } as const }];
        const sent = answerRequests(
            answerWith([], { skipped }),
            answerWith([], { skipped: [{ ...skipped[0], imported: true }], skippedImports: 0 }),
            answerWith([], { skipped })
        );
        await review();
        const anyway = page.getByRole('checkbox', { name: 'Import anyway' });

        await tab('1 Already in the cellar').click();
        await expect
            .element(dialog)
            .toMatchTextContent('Row 4: Already in the cellar: barcode W-12');
        await anyway.click();
        await expect.poll(() => sent).toHaveLength(2);
        await expect.element(anyway).toBeChecked();
        await anyway.click();

        await expect.poll(() => sent).toHaveLength(3);
        expect(asked(sent).map(({ choices }) => choices)).toEqual([
            {},
            { [csvRowKey('wineBottles.csv', 4)]: { action: 'import' } },
            {}
        ]);
    });

    it('drops the answer of a check that comes after that of the next one', async () => {
        const late = Promise.withResolvers<Response>();
        const lateAnswer = answerWith([vintage]);
        const read = vi.spyOn(lateAnswer, 'json');
        const sent = answerRequests(
            answerWith([vintage]),
            late.promise,
            answerWith([{ ...vintage, open: false }])
        );
        await review();

        await page.getByRole('radio', { name: 'Leave blank' }).click();
        await expect.poll(() => sent).toHaveLength(2);
        await expect.element(importRows).toBeDisabled();
        await page.getByRole('radio', { name: 'Ignore this row' }).click();
        await expect.element(importRows).toBeEnabled();
        late.resolve(lateAnswer);
        await expect.poll(() => read).toHaveResolved();

        await expect.element(tab('0 To settle')).toBeVisible();
        await expect.element(importRows).toBeEnabled();
    });

    describe('closed while it imports', () => {
        const cancel = dialog.getByRole('button', { name: 'Cancel' });
        /** Closes the review once it has sent the import, which answers when the test says so. */
        async function closeWhileImporting(
            close: () => Promise<unknown> = () => cancel.click(),
            ...next: Response[]
        ) {
            const answer = Promise.withResolvers<Response>();
            answerRequests(answerWith(), answer.promise, ...next);
            const shown = await review();
            await importRows.click();
            await close();
            await expect.element(dialog).not.toBeInTheDocument();
            expect(shown.onImported).not.toHaveBeenCalled();
            return { ...shown, answer };
        }

        it.each<[string, () => Promise<unknown>]>([
            ['Cancel', () => cancel.click()],
            ['the cross', () => dialog.getByRole('button', { name: 'Close' }).click()],
            ['Escape', () => userEvent.keyboard('{Escape}')]
        ])('with %s, says what was imported and reloads the page', async (_way, close) => {
            const { onImported, answer } = await closeWhileImporting(close);

            answer.resolve(importedWith());

            await expect.element(toast('Import done: 2 records imported.')).toBeVisible();
            expect(onImported).toHaveBeenCalledOnce();
            await expect.element(done).not.toBeInTheDocument();
        });

        it('says so once the page is left too', async () => {
            const { onImported, answer } = await closeWhileImporting(removeShown);

            answer.resolve(importedWith());

            await expect.poll(() => onImported).toHaveBeenCalledOnce();
            expect(toasts.items).toMatchObject([{ message: 'Import done: 2 records imported.' }]);
        });

        it('says why nothing was imported', async () => {
            const { onImported, answer } = await closeWhileImporting();

            answer.resolve(
                apiRefusal(422, 'import_row_refused', { file: 'wineBottles.csv', row: 3 })
            );

            await expect
                .element(toast(/Failed to import the CSV files: .* row 3 of wineBottles.csv/))
                .toBeVisible();
            expect(onImported).not.toHaveBeenCalled();
        });

        it('says that rows are left to settle, and to import again', async () => {
            const { onImported, answer } = await closeWhileImporting();
            const left = { ...reportOf([vintage]), success: false, dryRun: false };

            answer.resolve(apiRefusal(409, 'rows_to_settle', left));

            await expect
                .element(toast(/some rows are still to settle. Import the files again/))
                .toBeVisible();
            expect(onImported).not.toHaveBeenCalled();
        });

        it('leaves the review opened since as it is', async () => {
            const { onImported, props, answer } = await closeWhileImporting(
                undefined,
                answerWith([vintage])
            );
            props.open = true;
            await expect.element(dialog).toMatchTextContent('1 problem left to settle');

            answer.resolve(importedWith());

            await expect.element(toast('Import done: 2 records imported.')).toBeVisible();
            expect(onImported).toHaveBeenCalledOnce();
            await expect.element(tab(/To settle/)).toHaveAttribute('aria-selected', 'true');
            await expect.element(dialog).toMatchTextContent('1 problem left to settle');
            expect(props.open).toBe(true);
        });
    });

    it('leaves the review as it is when the check of one closed before it ends', async () => {
        const late = Promise.withResolvers<Response>();
        const lateAnswer = answerWith();
        const read = vi.spyOn(lateAnswer, 'json');
        answerRequests(late.promise, answerWith([vintage]));
        const { props } = await review();

        await dialog.getByRole('button', { name: 'Cancel' }).click();
        await expect.element(dialog).not.toBeInTheDocument();
        props.open = true;
        await expect.element(dialog).toMatchTextContent('1 problem left to settle');
        late.resolve(lateAnswer);
        await expect.poll(() => read).toHaveResolved();

        await expect.element(tab(/To settle/)).toHaveAttribute('aria-selected', 'true');
    });

    it('counts the problems that it does not list', async () => {
        answerRequests(answerWith([vintage], {}, 3));
        await review();

        await expect.element(page.getByText(/^3 more problems are not listed/)).toBeVisible();
    });

    it('goes from part to part with the arrow keys, each saying that it has no row', async () => {
        answerRequests(answerWith());
        await review();

        await tab(/Ready to import/).click();
        for (const name of [/Already in the cellar/, /To settle/, /Ignored/]) {
            await userEvent.keyboard('{ArrowRight}');
            await expect.element(tab(name)).toHaveFocus();
            await expect.element(page.getByRole('tabpanel')).toHaveTextContent('No row.');
        }
    });

    it('says why the files could not be checked, and imports nothing', async () => {
        answerRequests(apiRefusal(413, 'body_too_large'));
        await review();

        await expect
            .element(dialog.getByRole('alert'))
            .toHaveTextContent('The request is too large.');
        await expect.element(importRows).toBeDisabled();
    });

    it('keeps the answers when a later check fails, and checks them with the next one', async () => {
        const sent = answerRequests(
            answerWith([vintage]),
            'lost',
            answerWith([{ ...vintage, open: false }])
        );
        await review();

        await page.getByRole('radio', { name: 'Leave blank' }).click();
        await expect
            .element(dialog.getByRole('alert'))
            .toMatchTextContent('The server could not be reached');
        await expect.element(page.getByRole('radio', { name: 'Leave blank' })).toBeChecked();
        await expect.element(importRows).toBeDisabled();
        await page.getByRole('radio', { name: 'Ignore this row' }).click();

        await expect.element(importRows).toBeEnabled();
        await expect.element(dialog.getByRole('alert')).not.toBeInTheDocument();
        expect(asked(sent)[2].choices).toEqual({ vintage: { action: 'ignore' } });
    });

    it('neither imports nor checks anything more once cancelled', async () => {
        const sent = answerRequests(answerWith([vintage]));
        const { onImported, props } = await review();
        const ignore = page.getByRole('radio', { name: 'Ignore this row' });
        await expect.element(ignore).toBeVisible();

        // The check that follows an answer waits for a pause.
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
        try {
            await ignore.click();
            await dialog.getByRole('button', { name: 'Cancel' }).click();
            await expect.element(dialog).not.toBeInTheDocument();
            vi.runAllTimers();
        } finally {
            vi.useRealTimers();
        }

        expect(props.open).toBe(false);
        expect(sent).toHaveLength(1);
        expect(onImported).not.toHaveBeenCalled();
    });

    it('says that a first check failed, and checks the same files again', async () => {
        const answer = Promise.withResolvers<Response>();
        const sent = answerRequests('lost', answer.promise);
        await review();
        const part = page.getByRole('tabpanel');

        await expect
            .element(dialog.getByRole('alert'))
            .toMatchTextContent('The server could not be reached');
        await expect.element(part).toMatchTextContent('The files could not be checked.');
        await expect.element(part).not.toMatchTextContent('Checking…');
        await dialog.getByRole('button', { name: 'Try again' }).click();
        await expect.element(part).toMatchTextContent('Checking…');
        await expect.element(dialog.getByRole('alert')).not.toBeInTheDocument();
        answer.resolve(answerWith());

        await expect.element(tab(/Ready to import/)).toHaveAttribute('aria-selected', 'true');
        await expect.element(importRows).toBeEnabled();
        const files = sent.map(({ body }) => ((body as FormData).get('files') as File).name);
        expect(files).toEqual(['wineBottles.csv', 'wineBottles.csv']);
    });

    it('shows what is to settle when the second try finds some', async () => {
        answerRequests('lost', answerWith([vintage]));
        await review();

        await dialog.getByRole('button', { name: 'Try again' }).click();

        await expect.element(dialog).toMatchTextContent('1 problem left to settle');
        await expect.element(tab(/To settle/)).toHaveAttribute('aria-selected', 'true');
    });

    it('checks again with the answers of earlier imports when their check failed', async () => {
        const suggestion = { action: 'set', value: '2021' } as const;
        const sent = answerRequests(
            answerWith([{ ...vintage, suggestion }]),
            'lost',
            answerWith([{ ...vintage, open: false }])
        );
        await review();

        await expect.element(dialog).toMatchTextContent('The files could not be checked.');
        await dialog.getByRole('button', { name: 'Try again' }).click();

        await expect.element(importRows).toBeEnabled();
        await expect.element(dialog).not.toMatchTextContent('The files could not be checked.');
        await expect.element(tab(/To settle/)).toHaveAttribute('aria-selected', 'true');
        expect(asked(sent)[2].choices).toEqual({ vintage: suggestion });
    });

    it('takes no other answer while it imports', async () => {
        const answer = Promise.withResolvers<Response>();
        const settled = { ...vintage, open: false, answer: { action: 'ignore' } as const };
        answerRequests(answerWith([vintage]), answerWith([settled]), answer.promise);
        await review();
        await page.getByRole('radio', { name: 'Ignore this row' }).click();

        await importRows.click();

        // Where the user would click, whether the radio takes it or not
        await page.getByRole('radio', { name: 'Correct the value' }).click({ force: true });
        answer.resolve(apiRefusal(500, 'internal_error'));

        await expect.element(dialog.getByRole('alert')).toBeVisible();
        await expect.element(page.getByRole('radio', { name: 'Ignore this row' })).toBeChecked();
        await expect.element(importRows).toBeEnabled();
    });

    describe('with a correction chosen but not typed yet', () => {
        const correct = page.getByRole('radio', { name: 'Correct the value' }).first();
        const correction = page.getByRole('textbox', { name: 'Correct the value' });
        const ignored = { ...vintage, open: false, answer: { action: 'ignore' } as const };

        const corrected = { vintage: { action: 'set', value: '2021' } };

        it('waits for it, with nothing to check before it is typed', async () => {
            const sent = answerRequests(
                answerWith([vintage]),
                answerWith([ignored]),
                answerWith([{ ...vintage, open: false }])
            );
            await review();
            await page.getByRole('radio', { name: 'Ignore this row' }).click();
            await expect.element(importRows).toBeEnabled();

            vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
            try {
                await correct.click();
                await expect.element(dialog).toMatchTextContent('1 problem left to settle');
                vi.runAllTimers();
            } finally {
                vi.useRealTimers();
            }
            expect(sent).toHaveLength(2);
            await expect.element(importRows).toBeDisabled();
            await expect.element(correct).toBeChecked();
            await correction.fill('2021');
            await userEvent.keyboard('{Tab}');

            await expect.poll(() => sent).toHaveLength(3);
            await expect.element(importRows).toBeEnabled();
            expect(asked(sent)[2].choices).toEqual(corrected);
        });

        it('keeps what is typed when a check under way ends', async () => {
            const again = Promise.withResolvers<Response>();
            const sent = answerRequests(
                answerWith([vintage]),
                again.promise,
                answerWith([{ ...vintage, open: false }])
            );
            await review();
            await page.getByRole('radio', { name: 'Ignore this row' }).click();
            await expect.poll(() => sent).toHaveLength(2);

            await correct.click();
            await correction.fill('2021');
            again.resolve(answerWith([ignored]));

            await expect.element(tab('0 To settle')).toBeVisible();
            await expect.element(dialog).toMatchTextContent('1 problem left to settle');
            await expect.element(importRows).toBeDisabled();
            await expect.element(correct).toBeChecked();
            await expect.element(correction).toHaveValue('2021');
            await userEvent.keyboard('{Tab}');

            await expect.poll(() => sent).toHaveLength(3);
            await expect.element(importRows).toBeEnabled();
            expect(asked(sent)[2].choices).toEqual(corrected);
        });

        it('leaves ignored the other rows that "Ignore the rows left" settled', async () => {
            const other = { ...vintage, key: 'other', value: '2O22' };
            const others = { ...other, open: false, answer: ignored.answer };
            const sent = answerRequests(
                answerWith([vintage, other]),
                answerWith([ignored, others]),
                answerWith([{ ...vintage, open: false }, others])
            );
            await review();
            await dialog.getByRole('button', { name: 'Ignore the rows left' }).click();
            await expect.element(importRows).toBeEnabled();

            await correct.click();

            await expect.element(dialog).toMatchTextContent('1 problem left to settle');
            await expect.element(importRows).toBeDisabled();
            await correction.fill('2021');
            await userEvent.keyboard('{Tab}');

            await expect.poll(() => sent).toHaveLength(3);
            await expect.element(importRows).toBeEnabled();
            expect(asked(sent)[2].choices).toEqual({ '*': { action: 'ignore' }, ...corrected });
        });

        it('waits for it when it is chosen before the rows left are checked', async () => {
            const again = Promise.withResolvers<Response>();
            const sent = answerRequests(answerWith([vintage]), again.promise);
            await review();
            await dialog.getByRole('button', { name: 'Ignore the rows left' }).click();
            await expect
                .element(page.getByRole('radio', { name: 'Ignore this row' }))
                .toBeChecked();

            await correct.click();
            await expect.poll(() => sent).toHaveLength(2);
            again.resolve(answerWith([ignored]));

            await expect.element(tab('0 To settle')).toBeVisible();
            await expect.element(correct).toBeChecked();
            await expect.element(importRows).toBeDisabled();
        });

        it('is ignored after all with the rows left', async () => {
            const sent = answerRequests(
                answerWith([vintage]),
                answerWith([{ ...vintage, open: false }]),
                answerWith([ignored])
            );
            await review();
            await page.getByRole('radio', { name: 'Leave blank' }).click();
            await expect.element(importRows).toBeEnabled();
            await correct.click();

            await dialog.getByRole('button', { name: 'Ignore the rows left' }).click();

            await expect.poll(() => sent).toHaveLength(3);
            await expect.element(importRows).toBeEnabled();
            await expect
                .element(page.getByRole('radio', { name: 'Ignore this row' }))
                .toBeChecked();
            expect(asked(sent)[2].choices).toEqual({ '*': { action: 'ignore' } });
        });
    });

    it('stays on what is to settle when the answer of an earlier import is changed meanwhile', async () => {
        const again = Promise.withResolvers<Response>();
        const suggestion = { action: 'set', value: '2021' } as const;
        const sent = answerRequests(answerWith([{ ...vintage, suggestion }]), again.promise);
        await review();
        await expect.poll(() => sent).toHaveLength(2);

        const correction = page.getByRole('textbox', { name: 'Correct the value' });
        await correction.fill('');
        await userEvent.keyboard('{Tab}');
        again.resolve(answerWith([{ ...vintage, open: false, answer: suggestion }]));

        await expect.element(tab('0 To settle')).toHaveAttribute('aria-selected', 'true');
        await expect.element(dialog).toMatchTextContent('1 problem left to settle');
        await expect.element(importRows).toBeDisabled();
        await expect.element(correction).toHaveValue('');
    });

    it('does not suggest again the answer of an earlier import once it is taken back', async () => {
        const suggestion = { action: 'wine', wine: { id: 'old' } } as const;
        const wine: CsvIssueDTO = { ...vintage, kind: 'wine', value: 'Clos', suggestion };
        const wineReport = (open: boolean) => {
            const report = reportOf([{ ...wine, open }]);
            const old = { wine: { id: 'old' }, name: 'Old wine', producer: null } as const;
            report.review!.wines = [
                {
                    ...old,
                    appellation: null,
                    region: null,
                    classification: null,
                    type: null,
                    color: null,
                    rating: null,
                    grapeVarieties: [],
                    description: null
                }
            ];
            return Response.json(report);
        };
        const again = Promise.withResolvers<Response>();
        const sent = answerRequests(wineReport(true), wineReport(false), again.promise);
        await review();
        await expect.element(importRows).toBeEnabled();
        const another = page.getByRole('radio', { name: 'Another wine' });
        await expect.element(another).toBeChecked();

        await page.getByRole('radio', { name: 'Ignore this row' }).click();
        await expect.poll(() => sent).toHaveLength(3);
        await another.click();
        again.resolve(wineReport(true));

        await expect.element(tab('1 To settle')).toBeVisible();
        await expect.element(another).toBeChecked();
        await expect.element(importRows).toBeDisabled();
        expect(sent).toHaveLength(3);
    });
});
