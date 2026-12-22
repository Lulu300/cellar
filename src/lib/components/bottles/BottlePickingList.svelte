<script lang="ts">
    import { MapPin, X } from '@lucide/svelte';
    import ScrollRegion from '#lib/components/layout/ScrollRegion.svelte';
    import { buttonVariants } from '#lib/components/ui/button/index.js';
    import { m } from '#lib/paraglide/messages.js';
    import type { BottleToDrinkDTO } from '#lib/shared/dto.js';
    import { bottleName, bottleLocation } from './bottle-table.js';
    import { pickingOrder, type selectionScope } from './to-drink.js';

    let {
        bottles,
        scope,
        onRemove
    }: {
        bottles: BottleToDrinkDTO[];
        scope: ReturnType<typeof selectionScope>;
        /** During review only. A change dialog shows the exact set it will submit. */
        onRemove?: (id: string, next?: HTMLElement | null) => void;
    } = $props();

    const ordered = $derived(bottles.toSorted(pickingOrder));
    const buttons: Record<string, HTMLElement | null> = {};

    function neighbour(index: number) {
        const adjacent = ordered[index + 1] ?? ordered[index - 1];
        return adjacent && buttons[adjacent.id];
    }
</script>

<ScrollRegion class={onRemove ? 'max-h-[60dvh]' : 'max-h-36'}>
    <ul class="divide-y text-sm">
        {#each ordered as bottle, index (bottle.id)}
            {@const location = bottleLocation(bottle.storageCase)}
            {@const details = [
                bottle.definition.producer,
                bottle.definition.color,
                bottle.format,
                bottle.barcode
            ]
                .filter(Boolean)
                .join(' · ')}
            {@const name = bottleName(bottle)}
            <li class="flex items-center gap-2 py-2">
                <div class="min-w-0 flex-1 wrap-anywhere">
                    <div class="flex items-center gap-1 font-medium">
                        <MapPin class="size-4 shrink-0 text-primary-text" aria-hidden="true" />
                        {location}
                    </div>
                    <div>{name}</div>
                    <div class="text-xs text-muted-foreground">
                        {details}
                    </div>
                    {#if scope.hidden.has(bottle.id)}
                        <span class="text-xs font-medium text-primary-text">
                            {m['drinking.hidden']()}
                        </span>
                    {:else if scope.otherPages.has(bottle.id)}
                        <span class="text-xs text-muted-foreground">
                            {m['drinking.other_page']()}
                        </span>
                    {/if}
                </div>
                {#if onRemove}
                    {@const label = m['drinking.remove_bottle']({
                        bottle: [name, location, details].filter(Boolean).join(' · ')
                    })}
                    <button
                        type="button"
                        bind:this={buttons[bottle.id]}
                        class={buttonVariants({ variant: 'ghost', size: 'icon', class: 'size-10' })}
                        title={label}
                        aria-label={label}
                        onclick={() => onRemove(bottle.id, neighbour(index))}
                    >
                        <X aria-hidden="true" />
                    </button>
                {/if}
            </li>
        {/each}
    </ul>
</ScrollRegion>
