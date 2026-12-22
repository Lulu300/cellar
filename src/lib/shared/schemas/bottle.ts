import { z } from 'zod';
import { BottleAvailability } from '#lib/shared/bottle-availability.js';
import { storedBarcode } from '#lib/shared/barcode.js';
import { MAX_BOTTLES_PER_LOOKUP } from '#lib/shared/bottle-lookup.js';
import { id, longText, optionalDate, optionalId } from './common.js';
import { formNumbers, formTexts } from './form.js';

// The bounds are loose: the imports check each bottle of a file with these rules, so a tighter
// bound would refuse bottles that earlier versions stored. A vintage of 0 is accepted, as none.
// A negative price or value is refused: an import repairs it first, as migration 0015 repaired
// those stored (imported-rows.ts).

/** A year, or null. */
const year = z
    .int()
    .min(0)
    .max(9999)
    .nullish()
    .transform((value) => value ?? null);

/**
 * A year, or null. 0 means no vintage and is stored as null: the CSV import of 0.6.0 and earlier
 * wrote 0 for a blank vintage, which their exports still hold (DATA-09).
 */
const vintage = year.transform((value) => (value === 0 ? null : value));

/** A price or a value, or null: 0 or more. */
const amount = z
    .number()
    .min(0)
    .nullish()
    .transform((value) => value ?? null);

/** The most characters of a barcode that a request gives. */
export const BARCODE_MAX_LENGTH = 1000;

/** Text or a number, as a scanner or a spreadsheet gives it; stored trimmed, null when blank. */
const barcode = z
    .union([z.string().max(BARCODE_MAX_LENGTH), z.number()])
    .nullish()
    .transform((value) => (value == null ? null : storedBarcode(String(value))));

/**
 * A start or an end of the drinking window, « à partir de » or « avant fin »: a year, YYYY, or a
 * month of a year, YYYY-MM; null, empty or left out for none. That the end does not come before the
 * start is checked with the bottle stored (bottles service), as a PATCH may give only one of them.
 */
const yearMonth = z
    .string()
    .trim()
    // Or empty, as a form sends it: the pattern of the OpenAPI description says so too.
    .regex(/^([1-9]\d{3}(-(0[1-9]|1[0-2]))?)?$/, {
        message: 'A year, YYYY, or a month of a year, YYYY-MM'
    })
    .nullish()
    .transform((value) => value || null);

const availability = z.enum(BottleAvailability);

/** Every field of a bottle, as a POST or an import gives them. */
export const bottleSchema = z.object({
    definitionId: id,
    formatId: id,
    originId: optionalId,
    vintage,
    optimum: year,
    drinkFrom: yearMonth,
    drinkBefore: yearMonth,
    purchasePrice: amount,
    purchaseDate: optionalDate,
    currentValue: amount,
    currentValueDate: optionalDate,
    storageCaseId: optionalId,
    notes: longText,
    barcode,
    availability: availability.default(BottleAvailability.AVAILABLE),
    consumedDate: optionalDate
});

export type BottleInput = z.output<typeof bottleSchema>;

/**
 * Some fields of a bottle: a PATCH changes only those it names. A field the schema does not know
 * is refused rather than ignored, so that a misspelt one does not answer 200 for nothing.
 */
export const bottleChangesSchema = bottleSchema
    // Without its default, which would set every bottle patched back to available
    .extend({ availability })
    .partial()
    .strict();

export type BottleChanges = z.output<typeof bottleChangesSchema>;

/**
 * The most bottles one PATCH changes: well above a cellar's size, and below the number of
 * variables that one SQLite statement takes (32766).
 */
const MAX_BOTTLES_PER_UPDATE = 10_000;

/**
 * The same changes for each bottle of `ids`, and a note to add after the notes of each one, as a
 * note typed when consuming bottles: their own notes stay.
 */
export const bulkBottleChangesSchema = z
    .object({
        ids: z.array(id).min(1).max(MAX_BOTTLES_PER_UPDATE),
        changes: bottleChangesSchema,
        addedNote: longText
    })
    .strict();

/** The body of a PATCH of several bottles, as the client sends it. */
export type BulkBottleChangesBody = z.input<typeof bulkBottleChangesSchema>;

/** The query of GET /api/bottles, which names the bottles to give by their id or full barcode. */
export const bottleLookupQuery = z.object({
    id: z.array(id).max(MAX_BOTTLES_PER_LOOKUP),
    barcode: z.array(z.string().trim().min(1).max(BARCODE_MAX_LENGTH)).max(MAX_BOTTLES_PER_LOOKUP)
});

/** The largest number of bottles one request creates, each with its own row and barcode. */
const MAX_BOTTLES_PER_REQUEST = 100;

const quantity = z.int().min(1).max(MAX_BOTTLES_PER_REQUEST);
const allocation = z.strictObject({ caseId: id, quantity });
export type CaseAllocation = z.output<typeof allocation>;

/** A split replaces the single case and accounts for every bottle exactly once. */
export function validAllocations(
    { quantity, allocations }: { quantity: number; allocations?: CaseAllocation[] },
    caseId: string | null
) {
    return (
        !allocations ||
        (caseId === null &&
            new Set(allocations.map((row) => row.caseId)).size === allocations.length &&
            allocations.reduce((sum, row) => sum + row.quantity, 0) === quantity)
    );
}

export const newBottlesSchema = bottleSchema
    .extend({
        quantity: quantity.default(1),
        allocations: z
            .array(allocation)
            .min(2)
            .max(MAX_BOTTLES_PER_REQUEST)
            .optional()
            .describe(
                'For available bottles only, instead of storageCaseId. Give distinct cases whose quantities add up to quantity.'
            )
    })
    .refine(
        (purchase) =>
            validAllocations(purchase, purchase.storageCaseId) &&
            (!purchase.allocations || purchase.availability === BottleAvailability.AVAILABLE),
        {
            path: ['allocations'],
            message:
                'Split available bottles between distinct cases, without storageCaseId, for the full quantity'
        }
    );

/** Keep a malformed split invalid: dropping it would create the purchase without a case. */
function allocationsFromForm(form: FormData) {
    const values = form.getAll('allocations');
    if (!values.length) return {};
    if (values.length !== 1 || typeof values[0] !== 'string') return { allocations: null };
    try {
        return { allocations: JSON.parse(values[0]) as unknown };
    } catch {
        return { allocations: null };
    }
}

/**
 * The bottle of the bottle form, for newBottlesSchema or bottleChangesSchema to check: only the
 * fields it holds, as an edit sends only those that changed.
 */
export function bottleFromForm(form: FormData) {
    return {
        ...formTexts(form, [
            'definitionId',
            'formatId',
            'originId',
            'purchaseDate',
            'currentValueDate',
            'storageCaseId',
            'notes',
            'barcode',
            'drinkFrom',
            'drinkBefore',
            'availability',
            'consumedDate'
        ]),
        ...formNumbers(form, ['vintage', 'optimum', 'purchasePrice', 'currentValue', 'quantity']),
        ...allocationsFromForm(form)
    };
}
