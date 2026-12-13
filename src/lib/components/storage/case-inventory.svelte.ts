import { SvelteMap, SvelteSet } from 'svelte/reactivity';
import { BottleAvailability } from '#lib/shared/bottle-availability.js';

interface Bottle {
    id: string;
    storageCaseId: string | null;
    availability: string;
    barcode: string | null;
}

/** A local count. Refreshing locations after a confirmed move keeps the readings. */
export class CaseInventory<B extends Bottle> {
    // A partial or differently capitalized code could identify another bottle.
    #byCode = new SvelteMap<string, B>();
    expected = $state.raw<B[]>([]);
    #moved = $state.raw<B[]>([]);
    #scans = new SvelteMap<string, number>();
    #manual = new SvelteSet<string>();

    constructor(private readonly caseId: string) {}

    refresh(bottles: B[]) {
        this.#byCode.clear();
        for (const bottle of bottles) {
            if (bottle.barcode) this.#byCode.set(bottle.barcode, bottle);
        }
        this.expected = bottles.filter(this.#expected);
        // A bottle ticked earlier may have moved during the count.
        this.#moved = bottles.filter((b) => this.#manual.has(b.id) && !this.#expected(b));
    }

    #expected = (bottle: B) =>
        bottle.storageCaseId === this.caseId &&
        bottle.availability === BottleAvailability.AVAILABLE;

    scan(input: string) {
        const code = input.trim();
        if (!code) return;
        this.#scans.set(code, (this.#scans.get(code) ?? 0) + 1);
    }

    checked(bottle: B) {
        return this.#manual.has(bottle.id) || (!!bottle.barcode && this.#scans.has(bottle.barcode));
    }

    toggle(bottle: B) {
        if (this.checked(bottle)) {
            this.#manual.delete(bottle.id);
            if (bottle.barcode) this.#scans.delete(bottle.barcode);
        } else {
            // A tick identifies the bottle even when another bottle takes its code later.
            this.#manual.add(bottle.id);
        }
    }

    remove(code: string) {
        this.#scans.delete(code);
    }

    dismissDuplicates(code: string) {
        const bottle = this.#byCode.get(code);
        if (bottle && this.#manual.has(bottle.id)) this.#scans.delete(code);
        else this.#scans.set(code, 1);
    }

    get results() {
        const found: B[] = [];
        const missing: B[] = [];
        for (const bottle of this.expected) {
            (this.checked(bottle) ? found : missing).push(bottle);
        }

        const unexpected = this.#moved.filter((b) => this.#manual.has(b.id));
        const unknown: string[] = [];
        const duplicates: { code: string; count: number }[] = [];
        let repeats = 0;
        for (const [code, count] of this.#scans) {
            const bottle = this.#byCode.get(code);
            const ticked = bottle && this.#manual.has(bottle.id);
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
