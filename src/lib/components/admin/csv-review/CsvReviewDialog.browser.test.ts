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

    // It should offer to check again too.
    it.fails('BUG-29: no longer shows a first check that failed as running', async () => {
        answerRequests('lost');
        await review();

        await expect
            .element(dialog.getByRole('alert'))
            .toMatchTextContent('The server could not be reached');
        await expect
            .element(page.getByRole('tabpanel'), { timeout: 500 })
            .not.toMatchTextContent('Checking…');
    });
});
