import { SvelteMap, SvelteSet } from 'svelte/reactivity';
import { BottleAvailability } from '#lib/shared/bottle-availability.js';
import { MAX_BOTTLES_PER_LOOKUP } from '#lib/shared/bottle-lookup.js';
import type { BottleWithDefinitionDTO, CaseInventoryDTO, Jsonified } from '#lib/shared/dto.js';

/** What the count shows of a bottle, or decides on. */
export interface CountedBottle {
    /** Null for a bottle known by its label alone. */
    id: string | null;
    /** The end of its id, when only its label is known. */
    idEnd?: string;
    barcode: string | null;
    vintage: number | null;
    format: string;
    availability: string;
    storageCaseId: string | null;
    storageCase: { id: string; name: string } | null;
    definition: { name: string; producer: string | null; color: string };
}

type Bottle = Jsonified<BottleWithDefinitionDTO>;

/** The labels of the answer, each as the bottle it is on. */
function labelledBottles({ labels, wines, cases }: Jsonified<CaseInventoryDTO>): CountedBottle[] {
    return labels.map(([barcode, idEnd, vintage, wine, format, place, availability]) => {
        const storageCase = place === null ? null : cases[place];
        return {
            id: null,
            idEnd,
            barcode,
            vintage,
            format,
            availability,
            storageCaseId: storageCase?.id ?? null,
            storageCase,
            definition: wines[wine]
        };
    });
}

/**
 * A local count. It loads every label, consumed bottles included, so that a scan needs no network:
 * an old label is a known discrepancy, not an unknown code. Loading again keeps the readings.
 */
export class CaseInventory {
    // A partial or differently capitalized code could identify another bottle.
    #byCode = new SvelteMap<string, CountedBottle>();
    expected = $state.raw<CountedBottle[]>([]);
    #moved = $state.raw<CountedBottle[]>([]);
    #scans = new SvelteMap<string, number>();
    #manual = new SvelteSet<string>();

    constructor(
        private readonly caseId: string,
        private readonly get: <T>(url: string) => Promise<T>
    ) {}

    /** Reads the case and the labels, anew after a change. When it throws, the count is unchanged. */
    async load() {
        const answer = await this.get<Jsonified<CaseInventoryDTO>>(
            `/api/storage-cases/${this.caseId}/inventory`
        );
        // A bottle ticked earlier may have left the case during the count.
        const inCase = answer.bottles.map(({ id }) => id);
        const gone = [...this.#manual].filter((id) => !inCase.includes(id));
        const moved = await this.#find('id', gone);
        // Last, the bottles read in full: they take the place of their label alone.
        const bottles = [...labelledBottles(answer), ...answer.bottles, ...moved];

        this.#byCode.clear();
        for (const bottle of bottles) {
            if (bottle.barcode) this.#byCode.set(bottle.barcode, bottle);
        }
        this.expected = [...answer.bottles, ...moved].filter((bottle) => this.#expected(bottle));
        this.#moved = moved.filter((bottle) => !this.#expected(bottle));
    }

    /**
     * Loads the count again and gives the bottle to move, or null when it was deleted or no longer
     * is what the count showed: a second person may have moved, drunk or relabelled it since.
     */
    async recheck(bottle: CountedBottle): Promise<Bottle | null> {
        await this.load();
        // Read last, so that a change made while the count loaded is seen too.
        const [current] = bottle.id
            ? await this.#find('id', [bottle.id])
            : await this.#find('barcode', [bottle.barcode!]);
        const same =
            current?.id.endsWith(bottle.idEnd ?? '') &&
            current.storageCaseId === bottle.storageCaseId &&
            current.availability === bottle.availability &&
            current.barcode === bottle.barcode;
        if (same) return current;
        // It may have changed since the load above: the count shows it as it is now.
        await this.load();
        return null;
    }

    async #find(key: 'id' | 'barcode', values: string[]) {
        const found: Bottle[] = [];
        for (let i = 0; i < values.length; i += MAX_BOTTLES_PER_LOOKUP) {
            const chunk = values.slice(i, i + MAX_BOTTLES_PER_LOOKUP);
            const query = chunk.map((value) => `${key}=${encodeURIComponent(value)}`).join('&');
            found.push(...(await this.get<Bottle[]>(`/api/bottles?${query}`)));
        }
        return found;
    }

    #ticked(bottle: CountedBottle) {
        return bottle.id !== null && this.#manual.has(bottle.id);
    }

    #expected(bottle: CountedBottle) {
        return (
            bottle.storageCaseId === this.caseId &&
            bottle.availability === BottleAvailability.AVAILABLE
        );
    }

    scan(input: string) {
        const code = input.trim();
        if (!code) return;
        this.#scans.set(code, (this.#scans.get(code) ?? 0) + 1);
    }

    checked(bottle: CountedBottle) {
        return this.#ticked(bottle) || (!!bottle.barcode && this.#scans.has(bottle.barcode));
    }

    toggle(bottle: CountedBottle) {
        if (this.checked(bottle)) {
            if (bottle.id) this.#manual.delete(bottle.id);
            if (bottle.barcode) this.#scans.delete(bottle.barcode);
        } else if (bottle.id) {
            // A tick identifies the bottle even when another bottle takes its code later.
            this.#manual.add(bottle.id);
        }
    }

    remove(code: string) {
        this.#scans.delete(code);
    }

    dismissDuplicates(code: string) {
        const bottle = this.#byCode.get(code);
        if (bottle && this.#ticked(bottle)) this.#scans.delete(code);
        else this.#scans.set(code, 1);
    }

    get results() {
        const found: CountedBottle[] = [];
        const missing: CountedBottle[] = [];
        for (const bottle of this.expected) {
            (this.checked(bottle) ? found : missing).push(bottle);
        }

        const unexpected = this.#moved.filter((bottle) => this.#ticked(bottle));
        const unknown: string[] = [];
        const duplicates: { code: string; count: number }[] = [];
        let repeats = 0;
        for (const [code, count] of this.#scans) {
            const bottle = this.#byCode.get(code);
            const ticked = bottle && this.#ticked(bottle);
            if (!bottle) unknown.push(code);
            else if (!this.#expected(bottle) && !ticked) unexpected.push(bottle);
            const extra = ticked ? count : count - 1;
            if (extra > 0) {
                duplicates.push({ code, count: extra });
                repeats += extra;
            }
        }
        return { found, missing, unexpected, unknown, duplicates, repeats };
    }
}
