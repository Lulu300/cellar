import { invalidate } from '$app/navigation';
import { SvelteSet } from 'svelte/reactivity';
import { ApiError, request } from '#lib/api/client.js';
import { ADMIN_DATA, CELLAR } from '#lib/shared/dependencies.js';
import { ADMIN_PER_PAGE, clampPage } from '#lib/utils/pagination.js';

/**
 * A list of the admin as EntityListPanel shows it: its search, its page, and its deletions. A
 * deletion that the API refuses because the entry is in use keeps the reason next to the entry.
 */
export abstract class EntityList<T extends { id: string }> {
    /** Why the API refused to delete an entry, by id. */
    inUse = $state<Record<string, string>>({});
    /** The entries being deleted. */
    readonly deleting = new SvelteSet<string>();

    /** @param endpoint the URL of the API collection: DELETE goes to `<endpoint>/<id>` */
    constructor(readonly endpoint: string) {}

    abstract get query(): string;
    abstract get page(): number;
    abstract set page(page: number);
    /** The entries of the page shown. */
    abstract get paged(): T[];
    /** How many entries the search and filters leave. */
    abstract get total(): number;
    /** Whether the search and filters leave some entries out. */
    abstract get isFiltered(): boolean;

    /** Changes the search, which starts again from the first page. */
    abstract search(query: string): void;

    /**
     * Deletes the entry, then reloads the page's data. An entry already deleted, in another tab
     * say, counts as deleted: the reload drops it. Throws the ApiError of a refusal; an `in_use`
     * one is also kept in `inUse`.
     */
    async remove(id: string, query = ''): Promise<void> {
        delete this.inUse[id];
        this.deleting.add(id);
        try {
            await request(`${this.endpoint}/${id}${query}`, { method: 'DELETE' });
            await Promise.all([invalidate(ADMIN_DATA), invalidate(CELLAR)]);
        } catch (error) {
            if (error instanceof ApiError && error.code === 'not_found') {
                await Promise.all([invalidate(ADMIN_DATA), invalidate(CELLAR)]);
                return;
            }
            if (error instanceof ApiError && error.code === 'in_use') {
                this.inUse[id] = error.message;
            }
            throw error;
        } finally {
            this.deleting.delete(id);
        }
    }
}

/** A list of the admin that the page loads whole, searched and paged in the browser. */
export class EntityCollection<T extends { id: string }> extends EntityList<T> {
    #query = $state('');
    #page = $state(1);

    readonly #items: () => T[];
    readonly #matches: (item: T, query: string) => boolean;

    /**
     * @param items the entries, read on each use: the page's data, which a reload replaces
     * @param endpoint see EntityList
     * @param matches whether an entry matches the search, given trimmed, and any other filter of
     * the page; called with an empty search too
     */
    constructor(items: () => T[], endpoint: string, matches: (item: T, query: string) => boolean) {
        super(endpoint);
        this.#items = items;
        this.#matches = matches;
    }

    get items(): T[] {
        return this.#items();
    }

    filtered = $derived.by(() => {
        const query = this.#query.trim();
        return this.items.filter((item) => this.#matches(item, query));
    });

    get query(): string {
        return this.#query;
    }

    get total(): number {
        return this.filtered.length;
    }

    get isFiltered(): boolean {
        return this.filtered.length < this.items.length;
    }

    /** The page shown: the last one once the list has shrunk below it, after a deletion. */
    get page(): number {
        return clampPage(this.#page, this.filtered.length, ADMIN_PER_PAGE);
    }

    set page(page: number) {
        this.#page = page;
    }

    #paged = $derived(
        this.filtered.slice((this.page - 1) * ADMIN_PER_PAGE, this.page * ADMIN_PER_PAGE)
    );

    get paged(): T[] {
        return this.#paged;
    }

    search(query: string) {
        this.#query = query;
        this.#page = 1;
    }
}
