import { EntityList } from '#lib/components/admin/entity-collection.svelte.js';
import { DebouncedText } from '#lib/components/wines/debounced-text.svelte.js';
import {
    EMPTY_ADMIN_BOTTLE_QUERY,
    type AdminBottleQuery
} from '#lib/shared/schemas/bottle-list.js';
import { changedParams } from '#lib/utils/pagination.js';
import { showTablePage } from '#lib/utils/table-navigation.js';

/** One page of the bottles, as the load function gives it for the query of the URL. */
interface BottlePage<T> {
    query: AdminBottleQuery;
    items: T[];
    page: number;
    total: number;
    totalBottles: number;
}

/**
 * The bottles of the admin, searched, filtered and paged by the server from the URL. The controls
 * show a choice at once, before its page arrives.
 */
export class BottleCollection<T extends { id: string }> extends EntityList<T> {
    readonly #data: () => BottlePage<T>;
    // The choices last sent to the URL. Each navigation writes them all, so that one overtaken by
    // the next loses nothing.
    #chosen = $state.raw(EMPTY_ADMIN_BOTTLE_QUERY);
    readonly #text: DebouncedText;

    /** @param data the page's data, read on each use */
    constructor(data: () => BottlePage<T>) {
        super('/api/bottles');
        this.#data = data;
        this.#chosen = data().query;
        this.#text = new DebouncedText(this.#chosen.search, (search) => this.filter({ search }));
    }

    get query(): string {
        return String(this.#text.text ?? '');
    }

    get filters(): AdminBottleQuery {
        return this.#chosen;
    }

    get paged(): T[] {
        return this.#data().items;
    }

    get total(): number {
        return this.#data().total;
    }

    get isFiltered(): boolean {
        return this.total < this.#data().totalBottles;
    }

    get page(): number {
        return this.#data().page;
    }

    set page(page: number) {
        this.#show(page);
    }

    search(query: string) {
        this.#text.text = query;
        this.#text.input();
    }

    /** Changes the search or some filters, which starts again from the first page. */
    filter(changes: Partial<AdminBottleQuery>) {
        this.#chosen = { ...this.#chosen, ...changes };
        this.#show(1);
    }

    #show(page: number) {
        void showTablePage({
            ...changedParams(this.#chosen, EMPTY_ADMIN_BOTTLE_QUERY),
            page: page === 1 ? null : page
        });
    }

    /** Takes the query of the page loaded: another one than chosen here comes from a link. */
    follow(query: AdminBottleQuery) {
        this.#text.follow(query.search);
        this.#chosen = query;
    }

    /** Drops the typing not yet passed on, for a page about to be left. */
    stop() {
        this.#text.stop();
    }
}
