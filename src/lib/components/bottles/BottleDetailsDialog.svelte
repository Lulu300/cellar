<script lang="ts">
    import { bottleLocation } from './bottle-table.js';
    import ScrollRegion from '#lib/components/layout/ScrollRegion.svelte';
    import type { ComponentProps } from 'svelte';
    import { goto } from '$app/navigation';
    import { ArrowRightLeft, CalendarClock } from '@lucide/svelte';
    import { SvelteSet } from 'svelte/reactivity';
    import { Dialog } from '#lib/components/ui/dialog/index.js';
    import ScrollingDialogContent from '#lib/components/layout/ScrollingDialogContent.svelte';
    import BottleTable from '#lib/components/bottles/BottleTable.svelte';
    import { ownedBottles } from '#lib/utils/wine-group-sort.js';
    import { sortBottles, type BottleSort } from '#lib/utils/bottle-sort.js';
    import BottleChangeDialogs from '#lib/components/bottles/BottleChangeDialogs.svelte';
    import BottleSelectionBar from '#lib/components/bottles/BottleSelectionBar.svelte';
    import { BottleDialogs, whenLoggedIn } from '#lib/components/bottles/bottle-dialogs.svelte.js';
    import WineBottleDialog from '#lib/components/bottles/WineBottleDialog.svelte';
    import { m } from '#lib/paraglide/messages.js';
    import type { DefinitionDTO, ListedBottleDTO } from '#lib/shared/dto.js';

    type Bottle = ListedBottleDTO;

    let {
        open = $bindable(false),
        wineDefinition = null,
        bottles,
        failed,
        scan,
        partialBarcode = false,
        unpricedOnly = false,
        onBottlesChanged,
        onClose
    }: {
        open?: boolean;
        wineDefinition?: Pick<DefinitionDTO, 'id' | 'name' | 'producer'> | null;
        bottles: Bottle[] | null;
        failed: boolean;
        /** The code of the bottle to select when the dialog opens, once found by the search. */
        scan: Pick<Bottle, 'barcode'> | null;
        partialBarcode?: boolean;
        unpricedOnly?: boolean;
        /** Called after a change to the bottles, for the parent to reload them. */
        onBottlesChanged: () => Promise<void> | void;
        onClose: () => void;
    } = $props();

    const selectedBottles = new SvelteSet<string>();
    // Where the focus goes once the selection is cleared
    let selectAllBox = $state<HTMLElement | null>(null);
    let sort = $state<BottleSort>({ column: 'purchaseDate', direction: 'desc' });

    const dialogs = new BottleDialogs<Bottle>(selectedBottles, () => onBottlesChanged());

    // Edit bottle dialog state
    let editingBottle = $state<ComponentProps<typeof WineBottleDialog>['editBottle']>(null);
    let showEditBottleDialog = $state(false);

    const sortedBottles = $derived(sortBottles(ownedBottles(bottles ?? []), sort));
    // A code can change in another tab between loading the list and opening the details.
    const match = $derived(scan && sortedBottles.find((bottle) => bottle.barcode === scan.barcode));
    let appliedScan = false;
    $effect(() => {
        if (!open) {
            appliedScan = false;
            return;
        }
        // Select only on the first response. A sort or an edit must not undo a manual clear.
        if (!scan || !bottles || appliedScan) return;
        appliedScan = true;
        if (match) selectedBottles.add(match.id);
    });

    const scannedBottle = $derived(match && selectedBottles.has(match.id) ? match : null);

    // Once the dialog has mounted and its selection bar has taken its place, bring the
    // checked box into view. Scrolling the entire row would pan a narrow screen sideways.
    $effect(() => {
        if (!open || !scannedBottle || !selectAllBox) return;
        const table = selectAllBox.closest('table');
        const frame = requestAnimationFrame(() => {
            table
                ?.querySelector('tbody [role="checkbox"][aria-checked="true"]')
                ?.scrollIntoView({ block: 'center', inline: 'nearest' });
        });
        return () => cancelAnimationFrame(frame);
    });

    function toggleBottleSelection(bottle: Bottle) {
        if (!selectedBottles.delete(bottle.id)) selectedBottles.add(bottle.id);
    }

    function selectAll(select: boolean) {
        selectedBottles.clear();
        if (select) sortedBottles.forEach((bottle) => selectedBottles.add(bottle.id));
    }

    function handleClose() {
        selectedBottles.clear();
        onClose();
        open = false;
    }

    function goToWinePage() {
        const id = wineDefinition?.id;
        if (!id) return;
        handleClose();
        void goto(`/wines/${encodeURIComponent(id)}`);
    }

    // A ticked bottle that has left the list is neither counted nor changed.
    function chosenBottles() {
        return sortedBottles.filter((bottle) => selectedBottles.has(bottle.id));
    }

    function editBottle(bottle: Bottle) {
        whenLoggedIn(() => {
            editingBottle = bottle;
            showEditBottleDialog = true;
        });
    }
</script>

<Dialog bind:open onOpenChange={(open) => !open && handleClose()}>
    <ScrollingDialogContent class="max-w-6xl sm:max-w-6xl">
        {#snippet title()}
            {#if wineDefinition}
                <button
                    type="button"
                    class="line-clamp-2 text-left [overflow-wrap:anywhere] hover:underline hover:text-primary-text transition-colors"
                    onclick={goToWinePage}
                    title={m['wine_details.view_wine_page']()}
                >
                    {wineDefinition.name}
                    {#if wineDefinition.producer}
                        – {wineDefinition.producer}{/if}
                </button>
            {/if}
        {/snippet}

        <!-- Outside the scrolling table, and wrapping: the actions stay in view on a narrow screen. -->
        {#snippet toolbar()}
            {#if bottles}
                <!-- A gap rather than margins: the bar takes no room while nothing is ticked. -->
                <ScrollRegion class="flex max-h-[42dvh] shrink-0 flex-col gap-2 -mx-1">
                    <p class="text-sm text-muted-foreground">
                        {#if unpricedOnly}{m['wines.no_price']()} ·
                        {/if}
                        {m['admin.showing_bottles']({ count: sortedBottles.length })}
                    </p>
                    {#if scannedBottle}
                        <p class="rounded-md bg-accent px-3 py-2 text-sm [overflow-wrap:anywhere]">
                            {#if partialBarcode}
                                <strong class="block text-warning">
                                    {m['wines.partial_barcode']()}
                                </strong>
                            {/if}
                            {scannedBottle.vintage ?? m['wines.no_vintage']()} ·
                            {bottleLocation(scannedBottle.storageCase)} ·
                            <strong class="font-mono">{scannedBottle.barcode}</strong>
                        </p>
                    {/if}
                    <BottleSelectionBar
                        selection={{
                            size: chosenBottles().length,
                            clear: () => selectedBottles.clear()
                        }}
                        focusAfterClear={() => selectAllBox}
                        actions={[
                            {
                                label: m['drinking.window'](),
                                icon: CalendarClock,
                                run: () => (dialogs.dating = chosenBottles())
                            },
                            {
                                label: m['storage.move_to'](),
                                icon: ArrowRightLeft,
                                run: () => (dialogs.moving = chosenBottles())
                            },
                            {
                                label: m['admin.change_bottle_availability'](),
                                primary: true,
                                run: () => (dialogs.status = chosenBottles())
                            }
                        ]}
                    />
                </ScrollRegion>
            {/if}
        {/snippet}

        {#if failed}
            <p role="alert">{m['storage.failed_to_load_bottles']()}</p>
        {:else if !bottles}
            <p role="status">{m['storage.loading_bottles']()}</p>
        {:else}
            <BottleTable
                bottles={sortedBottles}
                columns={[
                    'location',
                    'drinking',
                    'availability',
                    'vintage',
                    'format',
                    'purchaseDate',
                    'origin',
                    'purchasePrice',
                    'barcode',
                    'notes'
                ]}
                {sort}
                onSort={(next) => (sort = next)}
                emptyMessage={unpricedOnly
                    ? m['storage.no_bottles_found']()
                    : m['wine_details.no_stock']()}
                selection={selectedBottles}
                onToggle={toggleBottleSelection}
                onToggleAll={selectAll}
                bind:selectAllBox
                onEdit={editBottle}
            />
        {/if}
    </ScrollingDialogContent>
</Dialog>

<BottleChangeDialogs {dialogs} />

<!-- Edit Bottle Dialog -->
<WineBottleDialog
    bind:open={showEditBottleDialog}
    editBottle={editingBottle}
    onSaved={dialogs.saved}
/>
