import { setImmediate } from 'node:timers/promises';
import { z } from 'zod';
import type { Tx } from '#lib/server/db/connection.js';
import { copyDatabaseInMemory, db } from '#lib/server/db/index.js';
import { debugLogger } from '#lib/server/debug.js';
import { ConflictError, tooLargeError } from '#lib/server/http/errors.js';
import { rowColumns } from '#lib/server/features/shared/imported-rows.js';
import { runAtOnce, runInTurns } from '#lib/server/turns.js';
import { tableOfFile } from '#lib/shared/csv-import.js';
import { keepChoices, keptChoices } from './choices';
import { isIdColumn, parseCsv, type CsvLines } from './parse';
import { ReferenceIndex, WINE_COLUMNS } from './referenceIndex';
import { fileLeftOut, importFile, type FileReport } from './pipeline';
import { choicesSchema, Review } from './review';
import { IMPORT_ORDER, parentOf, TABLES, type TableName } from './tables';

const debug = debugLogger('csv-import');

/** The largest upload of CSV files: far above a cellar of tens of thousands of bottles. */
export const MAX_CSV_UPLOAD_BYTES = 50 * 1024 * 1024;

const csvFile = z
    .file()
    .refine((file) => /\.csv$/i.test(file.name), 'Only CSV files are supported');

/** The form of an import: the files, each named after its table, and the options. */
export const csvImportForm = z.object({
    files: z.array(csvFile).min(1),
    delimiter: z.string().min(1).max(5).default(','),
    /** With automatic barcodes, every bottle gets a new one, even those that the file gives. */
    overrideAllBarcodes: z.stringbool().default(false),
    /** Answers the report of the import without writing anything. */
    dryRun: z.stringbool().default(false),
    /**
     * The answers of a review, as JSON: with them, even none, the report lists the problems that
     * rows share, and the import writes nothing while a row is left unsettled.
     */
    choices: z
        .string()
        .transform((text, context) => {
            try {
                return JSON.parse(text) as unknown;
            } catch {
                context.addIssue({ code: 'custom', message: 'Not JSON' });
                return z.NEVER;
            }
        })
        .pipe(choicesSchema)
        .optional()
});

type CsvImport = z.output<typeof csvImportForm>;
type ReadFile = ({ file: string; table: TableName } & CsvLines) | { report: FileReport };

async function readFile(file: File, delimiter: string): Promise<ReadFile> {
    const table = tableOfFile(file.name, IMPORT_ORDER);
    // The name has no table name, such as wineBottles.csv.
    if (!table) return { report: fileLeftOut(null, file.name, { code: 'no_table' }) };
    try {
        return { file: file.name, table, ...parseCsv(await file.text(), delimiter) };
    } catch (error) {
        debug(`${file.name} is not CSV:`, error);
        // csv-parse tells the line where the file stops being CSV.
        const { lines } = error as { lines?: number };
        return { report: fileLeftOut(table, file.name, { code: 'not_csv', line: lines }) };
    }
}

const orderOf = (read: ReadFile) => ('table' in read ? IMPORT_ORDER.indexOf(read.table) : -1);

/** Rolls the import back once its report is made: a review with rows unsettled. */
class RollBack extends Error {
    constructor(readonly reports: FileReport[]) {
        super('Rolled back');
    }
}

/** What a review lists, with what the user may choose from. */
function reviewOf(review: Review, index: ReferenceIndex) {
    const { issues, unlisted } = review.list();
    // The tables that the references name, and the parents of those that may be created.
    const targets = new Set(
        issues.flatMap(({ target, creatable }) => {
            if (!target) return [];
            const parent = creatable && parentOf(target)?.reference.table;
            return parent ? [target, parent] : [target];
        })
    );
    return {
        open: review.open,
        issues,
        unlisted,
        /** The names that each table referred to has, for a reference to take one. */
        names: Object.fromEntries([...targets].map((table) => [table, index.namesOf(table)])),
        /** Every wine, when bottles are to be put in one. */
        wines: issues.some((issue) => issue.kind === 'wine') ? index.allWineOptions() : []
    };
}

/**
 * Runs an import in a copy of the database, thrown away after: other requests are served meanwhile,
 * and what they write is neither in the import nor undone with it.
 */
async function checkInCopy(importInto: (tx: Tx) => Generator<void, FileReport[]>) {
    const copy = copyDatabaseInMemory();
    try {
        // Never committed: one transaction, as the import, instead of one for each row.
        copy.$client.exec('BEGIN');
        return await runInTurns(importInto(copy));
    } finally {
        copy.$client.close();
    }
}

/**
 * Runs an import in one transaction of the app's connection, without a pause: a request served
 * meanwhile would write in that transaction. Writes nothing when `unsettled` tells so at the end.
 */
function importInTransaction(
    importInto: (tx: Tx) => Generator<void, FileReport[]>,
    unsettled: () => boolean
): FileReport[] {
    try {
        return db.transaction((tx) => {
            const reports = runAtOnce(importInto(tx));
            if (unsettled()) throw new RollBack(reports);
            return reports;
        });
    } catch (error) {
        if (!(error instanceof RollBack)) throw error;
        return error.reports;
    }
}

/**
 * Imports CSV files into their tables, each after those it refers to, in one transaction. A row
 * that lacks something, or names a row the cellar does not have, is left out and reported; a row
 * that the database refuses cancels the whole import.
 */
export async function importCsv({
    files,
    delimiter,
    overrideAllBarcodes,
    dryRun,
    choices
}: CsvImport) {
    if (files.reduce((size, file) => size + file.size, 0) > MAX_CSV_UPLOAD_BYTES) {
        throw tooLargeError();
    }
    const read: ReadFile[] = [];
    // The requests that wait are served before and after the reading of each file.
    await setImmediate();
    for (const file of files) {
        read.push(await readFile(file, delimiter));
        await setImmediate();
    }
    read.sort((a, b) => orderOf(a) - orderOf(b));
    const started = performance.now();
    const review = choices && new Review(choices);
    let reviewed: ReturnType<typeof reviewOf> | undefined;
    /** The import in `tx`, a row at a time; returns its reports. */
    function* importInto(tx: Tx): Generator<void, FileReport[]> {
        const index = new ReferenceIndex(tx);
        const reports: FileReport[] = [];
        for (const file of read) {
            if (!('report' in file)) {
                reports.push(yield* importFile(tx, index, file, overrideAllBarcodes, review));
                continue;
            }
            const { table, file: name, errors } = file.report;
            const ignored = review?.ignoresFile(table, name, errors[0].problems[0]);
            reports.push(ignored ? { ...file.report, failedImports: 0, errors: [] } : file.report);
        }
        if (review) {
            review.suggest(
                keptChoices(
                    tx,
                    review.list().issues.map(({ key }) => key)
                ),
                index
            );
            reviewed = reviewOf(review, index);
            if (!dryRun && !review.open) keepChoices(tx, review.toKeep(index));
        }
        return reports;
    }
    const results = dryRun
        ? await checkInCopy(importInto)
        : importInTransaction(importInto, () => review?.open ?? false);
    for (const result of results) debug(result);
    debug(`${dryRun ? 'Checked' : 'Imported'} in ${Math.round(performance.now() - started)} ms`);

    const total = (count: (result: FileReport) => number) =>
        results.reduce((sum, result) => sum + count(result), 0);
    const summary = {
        totalImported: total((result) => result.successfulImports),
        totalSkipped: total((result) => result.skippedImports),
        totalFailed: total((result) => result.failedImports),
        totalIgnored: total((result) => result.ignoredImports),
        filesProcessed: files.length
    };
    const answer = {
        success: true,
        dryRun,
        message: `CSV import ${dryRun ? 'checked, nothing written' : 'completed'}: ${summary.totalImported} records imported, ${summary.totalSkipped} already in the cellar, ${summary.totalFailed} failed${reviewed ? `, ${summary.totalIgnored} ignored` : ''}.`,
        results,
        summary,
        ...(reviewed && { review: reviewed })
    };
    if (!dryRun && reviewed?.open) {
        throw new ConflictError(
            'rows_to_settle',
            `Nothing was imported: ${summary.totalFailed} rows are still to settle.`,
            {
                ...answer,
                success: false,
                message: 'CSV import checked, nothing written: rows are still to settle.'
            }
        );
    }
    return answer;
}

/**
 * How far down the import order a table comes: 1 for a table that refers to none, otherwise one
 * more than the furthest of those it refers to.
 */
function priorityOf(table: TableName): number {
    const references = Object.values(TABLES[table].references ?? {});
    return 1 + Math.max(0, ...references.map((reference) => priorityOf(reference.table)));
}

/**
 * The columns of a file of `table` that the import reads: those of the row, ids aside, and the
 * names of the rows it refers to.
 */
function columnsOf(table: TableName): { name: string; required: boolean }[] {
    const references = TABLES[table].references ?? {};
    const columns = Object.entries(rowColumns(table)).flatMap(([column, rule]) => {
        const reference = references[column];
        if (!reference) {
            // An id that is not a reference, such as the parent of a container, is never read.
            if (isIdColumn(column)) return [];
            return [{ name: column, required: !rule.safeParse(undefined).success }];
        }
        // A wine is named by more than its name, and a region within its country.
        const parent = parentOf(reference.table)?.reference.csvColumn;
        const naming =
            reference.table === 'wineDefinitions' ? WINE_COLUMNS : parent ? [parent] : [];
        return [
            { name: reference.csvColumn, required: reference.required },
            ...naming.map((name) => ({ name, required: false }))
        ];
    });
    // A column may come twice, such as the producer of a wine, which names its producerId, and
    // the country of a producer, which also names the country of its region.
    const required = new Map<string, boolean>();
    for (const column of columns) {
        required.set(column.name, required.get(column.name) || column.required);
    }
    return [...required].map(([name, required]) => ({ name, required }));
}

/**
 * The tables that the CSV import reads, by priority, which is an order of the import, with the
 * columns of their files: for the guide of the admin page, which also tells the table of the files
 * chosen by their names.
 */
export function csvImportTables() {
    return IMPORT_ORDER.map((table) => ({
        table,
        priority: priorityOf(table),
        columns: columnsOf(table)
    })).toSorted((a, b) => a.priority - b.priority);
}
