import { BottleAvailability } from '#lib/shared/bottle-availability.js';
import { findBarcodeMatches } from '#lib/shared/barcode.js';
import type { WineListGroupDTO } from '#lib/shared/dto.js';
import type { MovedBottle } from '#lib/components/bottles/case-move.js';

/** What the bulk entry reads of a bottle to decide what an action changes on it. */
export interface BulkBottle {
    id: string;
    availability: string;
    storageCaseId?: string | null;
    storageCase?: { id: string } | null;
}

type LineState = 'found' | 'ambiguous' | 'not_found' | 'duplicate';

/** A checked code: the bottles it found when it was checked, and the one chosen among them. */
export interface Line<B extends BulkBottle> {
    code: string;
    matches: B[];
    chosenId: string;
    included: boolean;
}

export interface Row<B extends BulkBottle> extends Line<B> {
    index: number;
    bottle: B | null;
    state: LineState;
    willChange: boolean;
    locationIgnored: boolean;
}

/** A bottle of the wine list that has a barcode, with its wine. */
export type BarcodedBottle = WineListGroupDTO['bottles'][number] & {
    barcode: string;
    definition: WineListGroupDTO['definition'];
};

/**
 * The bottles of the wine list that have a barcode, each with its wine: the list gives a wine's
 * bottles without repeating the wine on each.
 */
export function barcodedBottles<D, B extends { barcode: string | null }>(
    wines: { definition: D; bottles: B[] }[]
): (B & { barcode: string; definition: D })[] {
    return wines.flatMap(({ definition, bottles }) =>
        bottles.flatMap((bottle) =>
            bottle.barcode ? [{ ...bottle, barcode: bottle.barcode, definition }] : []
        )
    );
}

/**
 * The checked codes. Each finds its bottles by their labels in `labelled`, the wine list, which
 * lacks their ids: `lookUp` reads those bottles by their full barcodes. A bottle drunk or
 * relabelled since the list was loaded is not found any more.
 */
export async function checkCodes<B extends BulkBottle & { barcode: string | null }>(
    codes: string[],
    labelled: { barcode: string }[],
    lookUp: (barcodes: string[]) => Promise<B[]>
): Promise<Line<B>[]> {
    const found = codes.map((code) => findBarcodeMatches(labelled, code).map((b) => b.barcode));
    const bottles = await lookUp([...new Set(found.flat())]);
    const byBarcode = new Map(
        bottles
            .filter(({ availability }) => availability !== BottleAvailability.CONSUMED)
            .map((bottle) => [bottle.barcode, bottle])
    );
    return codes.map((code, i) => {
        const matches = found[i].flatMap((barcode) => byBarcode.get(barcode) ?? []);
        return {
            code,
            matches,
            chosenId: matches.length === 1 ? matches[0].id : '',
            included: true
        };
    });
}

export function currentCaseId(bottle: BulkBottle): string | null {
    return bottle.storageCaseId ?? bottle.storageCase?.id ?? null;
}

function finalAvailability(bottle: BulkBottle, availability: string): string {
    return availability || bottle.availability;
}

function statusChanges(bottle: BulkBottle, availability: string): boolean {
    return !!availability && availability !== bottle.availability;
}

// A consumed bottle is in no case (it only keeps the one it left), so a move never applies to it
function locationApplies(bottle: BulkBottle, availability: string, caseId: string): boolean {
    return !!caseId && finalAvailability(bottle, availability) !== BottleAvailability.CONSUMED;
}

function locationChanges(bottle: BulkBottle, availability: string, caseId: string): boolean {
    return locationApplies(bottle, availability, caseId) && currentCaseId(bottle) !== caseId;
}

/**
 * The checked bottles found, as a move to a case counts them, for the action that sets
 * `availability`: in the cellar or not, now and after the action.
 */
export function movedBottles<B extends BulkBottle>(
    rows: Row<B>[],
    availability: string
): MovedBottle[] {
    return rows
        .filter((row) => row.state === 'found' && row.included)
        .map(({ bottle }) => ({
            caseId: currentCaseId(bottle!),
            inCellar: bottle!.availability === BottleAvailability.AVAILABLE,
            inCellarAfter: finalAvailability(bottle!, availability) === BottleAvailability.AVAILABLE
        }));
}

/**
 * The rows of the checked lines, for the action that sets `availability` and the case `caseId`
 * (either may be ''). Each row reads its bottles in `current`, the bottles as last loaded: those
 * of a line date from when its code was checked, and the bottles may have changed since. A bottle
 * that `current` lacks, deleted meanwhile, keeps its old values: the server refuses it by name.
 */
export function computeRows<B extends BulkBottle>(
    lines: Line<B>[],
    current: Map<string, B>,
    availability: string,
    caseId: string
): Row<B>[] {
    const seenIds = new Set<string>();

    return lines.map((line, index) => {
        const matches = line.matches.map((match) => current.get(match.id) ?? match);
        const bottle = matches.find((match) => match.id === line.chosenId) || null;

        let state: LineState;
        if (matches.length === 0) {
            state = 'not_found';
        } else if (!bottle) {
            state = 'ambiguous';
        } else if (seenIds.has(bottle.id)) {
            state = 'duplicate';
        } else {
            state = 'found';
            seenIds.add(bottle.id);
        }

        return {
            ...line,
            matches,
            index,
            bottle,
            state,
            willChange:
                !!bottle &&
                (statusChanges(bottle, availability) ||
                    locationChanges(bottle, availability, caseId)),
            locationIgnored: !!bottle && !!caseId && !locationApplies(bottle, availability, caseId)
        };
    });
}
