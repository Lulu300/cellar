<script lang="ts">
    import { bottleLocation } from '#lib/components/bottles/bottle-table.js';
    import { Camera, ListChecks } from '@lucide/svelte';
    import BulkBarcodeDialog from '#lib/components/barcode/BulkBarcodeDialog.svelte';
    import QrScannerDialog from '#lib/components/barcode/QrScannerDialog.svelte';
    import { barcodedBottles, type BarcodedBottle } from '#lib/components/barcode/bulk-barcode.js';
    import { Button } from '#lib/components/ui/button/index.js';
    import { Input } from '#lib/components/ui/input/index.js';
    import { Label } from '#lib/components/ui/label/index.js';
    import { m } from '#lib/paraglide/messages.js';
    import { barcodeSearch } from './barcode-search.js';
    import type { WineListGroupDTO } from '#lib/shared/dto.js';
    import { quietButton } from '#lib/components/layout/button-states.js';

    /**
     * Finds a bottle of the list by its barcode, typed or scanned, and opens the bulk entry of
     * codes. The list holds only the bottles still owned, which the bottle dialog shows.
     */
    let {
        wines,
        code = $bindable(),
        onFound,
        onBottlesChanged
    }: {
        wines: WineListGroupDTO[];
        /** The code in the field, which the parent clears when the dialog of a bottle closes. */
        code: string;
        /** Called with the one bottle that a search found, or the one chosen among several. */
        onFound: (bottle: BarcodedBottle, partial: boolean) => void;
        /** Called after the bulk entry changed bottles, for the parent to reload them. */
        onBottlesChanged: () => Promise<void> | void;
    } = $props();

    let error = $state('');
    /** The codes of the bottles to choose among. */
    let foundCodes = $state.raw(new Set<string>());
    let partial = $state(false);
    let source = $state<'camera' | 'keyboard'>('keyboard');
    let showScanner = $state(false);
    let showBulkDialog = $state(false);

    const bottles = $derived(barcodedBottles(wines));
    // From the list as it is now: it may have loaded again since the search.
    const results = $derived(
        foundCodes.size ? bottles.filter(({ barcode }) => foundCodes.has(barcode)) : []
    );

    function clearResults() {
        error = '';
        foundCodes = new Set();
    }

    function search() {
        clearResults();
        const term = code.trim();
        if (!term) return;

        const found = barcodeSearch(bottles, term, source);
        partial = found.partial;
        if (found.selected) {
            onFound(found.selected, partial);
        } else if (found.matches.length) {
            foundCodes = new Set(found.matches.map(({ barcode }) => barcode));
        } else {
            error = m['wines.no_bottle_found']();
        }
    }

    function choose(bottle: BarcodedBottle) {
        code = bottle.barcode;
        foundCodes = new Set();
        onFound(bottle, partial);
    }

    function scanned(value: string) {
        source = 'camera';
        code = value;
        search();
    }
</script>

<div class="mt-4">
    <div class="space-y-2">
        <Label for="barcode">{m['wines.barcode_search']()}</Label>
        <form
            onsubmit={(e) => {
                e.preventDefault();
                search();
            }}
            class="flex flex-wrap gap-2 items-center"
        >
            <Input
                id="barcode"
                bind:value={code}
                aria-describedby="barcode-hint"
                class="basis-full sm:flex-1 sm:max-w-xs"
                oninput={() => {
                    source = 'keyboard';
                    clearResults();
                }}
            />
            <Button type="submit" variant="outline" size="sm">
                {m['wines.search']()}
            </Button>
            <Button
                type="button"
                variant="outline"
                size="sm"
                onclick={() => (showScanner = true)}
                title={m['scanner.title']()}
            >
                <Camera class="h-4 w-4" aria-hidden="true" />
                {m['wines.scan']()}
            </Button>
            <Button
                type="button"
                variant="outline"
                size="sm"
                onclick={() => (showBulkDialog = true)}
                title={m['bulk.title']()}
                aria-label={m['bulk.title']()}
            >
                <ListChecks class="h-4 w-4" aria-hidden="true" />
            </Button>
        </form>
        {#if error}
            <p class="text-sm text-destructive font-medium" role="alert">{error}</p>
        {/if}
        <!-- Under the field rather than inside it, where it did not fit on a phone -->
        <p id="barcode-hint" class="text-xs text-muted-foreground">
            {m['wines.barcode_search_hint']()}
        </p>

        {#if results.length > 0}
            <div class="mt-2 p-3 bg-muted/50 rounded-lg border max-w-lg">
                <p class="text-sm text-muted-foreground mb-2" role="status">
                    {#if partial}
                        <strong>{m['wines.partial_barcode']()}</strong> ·
                    {/if}
                    {m['wines.multiple_results_found']({ count: results.length })}
                </p>
                <div class="space-y-1 max-h-48 overflow-y-auto">
                    {#each results as bottle (bottle.barcode)}
                        <button
                            type="button"
                            class="w-full text-left px-3 py-2 rounded-md text-sm flex flex-wrap justify-between items-center gap-x-2 [overflow-wrap:anywhere] {quietButton}"
                            onclick={() => choose(bottle)}
                        >
                            <span class="font-mono text-primary-text">{bottle.barcode}</span>
                            <span class="text-muted-foreground">
                                {bottle.definition.name || m['common.not_available']()}
                                {#if bottle.vintage}
                                    ({bottle.vintage})
                                {/if}
                                {#if bottle.storageCase}
                                    · {bottleLocation(bottle.storageCase)}
                                {/if}
                            </span>
                        </button>
                    {/each}
                </div>
            </div>
        {/if}
    </div>
</div>

<BulkBarcodeDialog bind:open={showBulkDialog} {bottles} {onBottlesChanged} />

<QrScannerDialog bind:open={showScanner} onScan={scanned} />
