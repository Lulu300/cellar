import { caseOptions } from './bottle-options.js';
import { request } from '#lib/api/client.js';
import { m } from '#lib/paraglide/messages.js';
import type { Jsonified, StorageCase, StorageContainer } from '#lib/shared/dto.js';
import type { CaseAllocation } from '#lib/shared/schemas/bottle.js';
import { containerLabel } from '#lib/shared/storage.js';
import { toasts } from '#lib/stores/toast.svelte.js';

/**
 * The storage cases, in the order of the storage page, and the available bottles that each holds,
 * loaded once: how full a case is shows as soon as it is chosen, without a request per choice
 * whose answer could come after that of a later choice.
 */
export class CaseLoads {
    cases = $state.raw<Jsonified<StorageCase>[]>([]);
    loading = $state(true);
    #containers = $state.raw<Jsonified<StorageContainer>[]>([]);
    #occupancy = $state.raw<Record<string, number>>({});

    /** Loads them, again after a failure, which `failed` tells: in a toast, unless given. */
    async load(
        failed: () => void = () => toasts.add(m['bottles.cases_not_loaded'](), 'error', 5000)
    ) {
        this.loading = true;
        try {
            const [cases, containers, occupancy] = await Promise.all([
                request<Jsonified<StorageCase>[]>('/api/storage-cases'),
                request<Jsonified<StorageContainer>[]>('/api/storage-containers'),
                request<Record<string, number>>('/api/storage-occupancy')
            ]);
            this.cases = caseOptions(cases, containers);
            this.#containers = containers;
            this.#occupancy = occupancy;
            return true;
        } catch {
            failed();
            return false;
        } finally {
            this.loading = false;
        }
    }

    /** The cases container by container, under the name the storage page gives each container. */
    get byContainer() {
        return this.#containers
            .map((container) => ({
                id: container.id,
                name: containerLabel(container.name),
                cases: this.cases.filter(({ containerId }) => containerId === container.id)
            }))
            .filter(({ cases }) => cases.length > 0);
    }

    /** Prefer the selected case, then its neighbours in the order shown on the storage page.
     * With no choice yet, start where this wine is already stored, even if that case is full. */
    suggest(quantity: number, chosen: string, existing: string[]): CaseAllocation[] {
        const cases = this.byContainer.flatMap((container) => container.cases);
        const sameWine = cases.filter(({ id }) => existing.includes(id));
        const start = this.find(chosen) ?? sameWine.find((row) => this.free(row)) ?? sameWine[0];
        const pivot = cases.findIndex(({ id }) => id === start?.id);
        const order = cases
            .map((row, index) => ({
                row,
                distance:
                    row.containerId === start?.containerId ? Math.abs(index - pivot) : cases.length
            }))
            .sort((a, b) => a.distance - b.distance);
        const allocations: CaseAllocation[] = [];
        let left = quantity;
        for (const { row } of order) {
            // Even when the first case could hold them all, the user asked for a split.
            const count = Math.min(this.free(row), allocations.length ? left : left - 1);
            if (count <= 0) continue;
            allocations.push({ caseId: row.id, quantity: count });
            left -= count;
            if (left === 0) break;
        }
        return allocations;
    }

    find(id: string | null | undefined) {
        return this.cases.find((storageCase) => storageCase.id === id);
    }

    /** The available bottles in a case, which take a place each. */
    used(id: string): number {
        return this.#occupancy[id] ?? 0;
    }

    /** The places left in a case; none in a case that holds more than its capacity. */
    free(storageCase: Jsonified<StorageCase>): number {
        return Math.max(0, storageCase.capacity - this.used(storageCase.id));
    }
}
