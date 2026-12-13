<script lang="ts">
    import { onMount } from 'svelte';
    import { invalidate } from '$app/navigation';
    import { page } from '$app/state';
    import { Card, CardContent, CardHeader, CardTitle } from '#lib/components/ui/card/index.js';
    import BottleDetailsDialog from '#lib/components/bottles/BottleDetailsDialog.svelte';
    import BarcodeSearch from '#lib/components/wines/BarcodeSearch.svelte';
    import Pagination from '#lib/components/table/Pagination.svelte';
    import PageSizeSelect from '#lib/components/table/PageSizeSelect.svelte';
    import { PAGE_SIZES } from '#lib/shared/schemas/bottle-list.js';
    import { clampPage } from '#lib/utils/pagination.js';
    import WineCard from '#lib/components/wines/WineCard.svelte';
    import WineFilters from '#lib/components/wines/WineFilters.svelte';
    import WineListToolbar from '#lib/components/wines/WineListToolbar.svelte';
    import WineTable from '#lib/components/wines/WineTable.svelte';
    import { m } from '#lib/paraglide/messages.js';
    import { CELLAR } from '#lib/shared/dependencies.js';
    import type { WineGroupDTO } from '#lib/shared/dto.js';
    import { preferences } from '#lib/stores/preferences.svelte.js';
    import { showTablePage } from '#lib/utils/table-navigation.js';
    import {
        filterWines,
        matchingBottles,
        readWineListQuery,
        wineListParams,
        type WineListQuery,
        type WineListView
    } from '#lib/utils/wine-filters.js';
    import { sortWineGroups } from '#lib/utils/wine-group-sort.js';

    type Wine = WineGroupDTO['definition'];

    let {
        wineList,
        imageUrls,
        onEditWine,
        onDuplicateWine,
        onAddBottle
    }: {
        /** The wines with their bottles still owned, from the load function. */
        wineList: WineGroupDTO[];
        /** The URL of each image by its id. */
        imageUrls: Map<string, string>;
        onEditWine: (wine: Wine) => void;
        onDuplicateWine: (wine: Wine) => void;
        onAddBottle: (wine: Wine) => void;
    } = $props();

    // The search, filters and sort live in the URL: coming back from a wine finds them, and a
    // link shares them. Read primitives separately so changing page, perPage or view never
    // re-filters or re-sorts the cellar, and changing sort never re-filters it.
    const query = $derived(readWineListQuery(page.url.searchParams));
    const search = $derived(query.search);
    const type = $derived(query.type);
    const color = $derived(query.color);
    const region = $derived(query.region);
    const country = $derived(query.country);
    const origin = $derived(query.origin);
    const valuation = $derived(query.valuation);
    const vintage = $derived(query.vintage);
    const from = $derived(query.from);
    const to = $derived(query.to);
    const bottlesFilter = $derived(query.bottles);
    const count = $derived(query.count);
    const sort = $derived(query.sort);
    const dir = $derived(query.dir);

    function changeQuery(changes: Partial<WineListQuery>) {
        showTablePage(wineListParams(changes));
    }

    const activeFilters = $derived({
        search,
        type,
        color,
        region,
        country,
        origin,
        valuation,
        vintage,
        from,
        to,
        bottles: bottlesFilter,
        count
    });
    const filteredWines = $derived(filterWines(wineList, activeFilters));
    const shownWines = $derived(sortWineGroups(filteredWines, sort, dir));
    // Only the rendered rows are paged. Filters, totals and barcode searches cover the cellar.
    const currentPage = $derived(clampPage(query.page, shownWines.length, query.perPage));
    const pageWines = $derived(
        shownWines.slice((currentPage - 1) * query.perPage, currentPage * query.perPage)
    );
    let results: HTMLDivElement;
    async function changePage(next: number) {
        await showTablePage({ page: next === 1 ? null : next });
        results.focus({ preventScroll: true });
        results.scrollIntoView({ block: 'start' });
    }

    const matchCount = $derived(
        shownWines.some((wine) => wine.matchCount !== null)
            ? shownWines.reduce((total, wine) => total + (wine.matchCount ?? 0), 0)
            : null
    );
    const bottleCount = $derived(
        shownWines.reduce((total, wine) => total + wine.bottles.length, 0)
    );
    // Loaded by the root layout, for the menu too
    const outOfCellarCount: number = $derived(page.data.outOfCellarCount);

    // The preferences only set the first state: the switches do not change them. The server, which
    // cannot read them, renders the defaults.
    let imagesReady = $state(false);
    let showImages = $state(true);
    let preferredView = $state<WineListView>('cards');
    onMount(() => {
        showImages = preferences.showImages;
        imagesReady = true;
        preferredView = preferences.wineListView;
    });
    // A view chosen on the page stays in the URL, for the way back from a wine, a reload or a link.
    const view = $derived(query.view || preferredView);

    const imageUrl = (wine: Wine) =>
        imagesReady && showImages && wine.imageId ? imageUrls.get(wine.imageId) : undefined;

    // The code in the barcode field: it stays while the bottles that it found are shown.
    let barcode = $state('');

    // The wine whose bottles the dialog shows, and the bottle to select in it
    let detailsWine = $state.raw<Pick<Wine, 'id' | 'name' | 'producer'> | null>(null);
    let detailsBottleId = $state('');
    let partialBarcode = $state(false);
    let showBottleDetails = $state(false);
    // Read from the list, so that the dialog shows the bottles as reloaded after a change
    const unpricedOnly = $derived(!detailsBottleId && query.valuation === 'missing');
    const detailsBottles = $derived.by(() => {
        const bottles =
            wineList.find((wine) => wine.definition.id === detailsWine?.id)?.bottles ?? [];
        // Scanning always opens the bottle found, whatever the current filters.
        if (!unpricedOnly) return bottles;
        return matchingBottles(bottles, query) ?? bottles;
    });

    function openBottleDetails(
        wine: Pick<Wine, 'id' | 'name' | 'producer'>,
        bottleId = '',
        partial = false
    ) {
        detailsWine = wine;
        detailsBottleId = bottleId;
        partialBarcode = partial;
        showBottleDetails = true;
    }

    const reload = () => invalidate(CELLAR);
</script>

<div class="space-y-6">
    <Card class="max-md:py-4">
        <CardHeader class="hidden md:grid">
            <CardTitle>{m['common.filters']()}</CardTitle>
        </CardHeader>
        <CardContent class="relative px-3 sm:px-6">
            <WineFilters {query} onChange={changeQuery} />
            <BarcodeSearch
                wines={wineList}
                bind:code={barcode}
                onFound={(bottle, partial) =>
                    openBottleDetails(bottle.definition, bottle.id, partial)}
                onBottlesChanged={reload}
            />
            <WineListToolbar
                {query}
                onChange={changeQuery}
                wineCount={shownWines.length}
                {bottleCount}
                {matchCount}
                {outOfCellarCount}
                {view}
                bind:showImages
            />
        </CardContent>
    </Card>

    <div bind:this={results} tabindex="-1" class="scroll-mt-24 space-y-4 focus:outline-none">
        {#if shownWines.length > PAGE_SIZES[0]}
            <div class="flex flex-wrap items-center justify-between gap-3">
                <PageSizeSelect perPage={query.perPage} />
                <div class="min-w-0 grow">
                    <Pagination
                        page={currentPage}
                        perPage={query.perPage}
                        total={shownWines.length}
                        onPageChange={changePage}
                    />
                </div>
            </div>
        {/if}
        {#if shownWines.length === 0}
            <Card>
                <CardContent class="p-6 text-center">
                    <p class="text-muted-foreground">
                        {m['wines.no_wines_found']()}
                    </p>
                </CardContent>
            </Card>
        {:else if view === 'list'}
            <WineTable
                wines={pageWines}
                {imageUrl}
                {showImages}
                onEdit={onEditWine}
                onDuplicate={onDuplicateWine}
                {onAddBottle}
                onShowBottles={(wine) => openBottleDetails(wine)}
            />
        {:else}
            <!-- As many cards of 340 px or more as fit: the grid drops a column rather than squeeze them -->
            <div class="grid grid-cols-[repeat(auto-fill,minmax(min(340px,100%),1fr))] gap-4">
                {#each pageWines as { definition, bottles, matchCount } (definition.id)}
                    <WineCard
                        wine={definition}
                        {bottles}
                        {matchCount}
                        imageUrl={imageUrl(definition)}
                        showImage={showImages}
                        onEdit={onEditWine}
                        onDuplicate={onDuplicateWine}
                        {onAddBottle}
                        onShowBottles={(wine) => openBottleDetails(wine)}
                    />
                {/each}
            </div>
        {/if}
        <Pagination
            page={currentPage}
            perPage={query.perPage}
            total={shownWines.length}
            onPageChange={changePage}
        />
    </div>
</div>

<BottleDetailsDialog
    bind:open={showBottleDetails}
    wineDefinition={detailsWine}
    bottles={detailsBottles}
    autoSelectBottleId={detailsBottleId}
    {partialBarcode}
    {unpricedOnly}
    onBottlesChanged={reload}
    onClose={() => (barcode = '')}
/>
