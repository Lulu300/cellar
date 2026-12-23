<script lang="ts">
    import { tick, type ComponentProps } from 'svelte';
    import { invalidate } from '$app/navigation';
    import { page } from '$app/state';
    import { SvelteSet } from 'svelte/reactivity';
    import { ArrowRightLeft, CalendarClock } from '@lucide/svelte';
    import { BottleDialogs } from '#lib/components/bottles/bottle-dialogs.svelte.js';
    import BottleChangeDialogs from '#lib/components/bottles/BottleChangeDialogs.svelte';
    import BottlePickingList from '#lib/components/bottles/BottlePickingList.svelte';
    import BottleRowMenu from '#lib/components/bottles/BottleRowMenu.svelte';
    import BottleSelectionBar from '#lib/components/bottles/BottleSelectionBar.svelte';
    import BottleTable from '#lib/components/bottles/BottleTable.svelte';
    import DrinkingMark from '#lib/components/bottles/DrinkingMark.svelte';
    import { countedLabel } from '#lib/components/bottles/drinking.js';
    import {
        filterChoices,
        filterToDrink,
        groupByWine,
        readToDrinkQuery,
        selectionScope,
        shownFilters,
        TO_DRINK_COLUMNS,
        toDrinkParams,
        WINE_ROW_COLUMNS
    } from '#lib/components/bottles/to-drink.js';
    import WineBottleDialog from '#lib/components/bottles/WineBottleDialog.svelte';
    import ToggleChip from '#lib/components/forms/ToggleChip.svelte';
    import BackButton from '#lib/components/layout/BackButton.svelte';
    import { pageTitle } from '#lib/components/layout/navigation.js';
    import ChoiceButtons from '#lib/components/preferences/ChoiceButtons.svelte';
    import PageSizeSelect from '#lib/components/table/PageSizeSelect.svelte';
    import Pagination from '#lib/components/table/Pagination.svelte';
    import { Button } from '#lib/components/ui/button/index.js';
    import { Card, CardContent } from '#lib/components/ui/card/index.js';
    import { Label } from '#lib/components/ui/label/index.js';
    import DebouncedInput from '#lib/components/wines/DebouncedInput.svelte';
    import { m } from '#lib/paraglide/messages.js';
    import { CELLAR } from '#lib/shared/dependencies.js';
    import type { DrinkingRank } from '#lib/shared/drinking.js';
    import { sortBottles } from '#lib/utils/bottle-sort.js';
    import { clampPage } from '#lib/utils/pagination.js';
    import { showTablePage } from '#lib/utils/table-navigation.js';
    import { wineColorStyle } from '#lib/utils/wine-color.js';

    let { data } = $props();

    type Bottle = (typeof data.bottles)[number];

    // The view, filters, sort and page live in the URL: a reload or the way back finds them.
    // Read primitives separately so changing page, perPage or view does not re-filter or re-sort.
    const query = $derived(readToDrinkQuery(page.url.searchParams));
    const rank = $derived(query.rank);
    const color = $derived(query.color);
    const search = $derived(query.search);
    const sortColumn = $derived(query.sort);
    const sortDirection = $derived(query.direction);

    /** Shows the first page with a new view or filter. */
    function change(changes: Parameters<typeof toDrinkParams>[0]) {
        void showTablePage({ ...toDrinkParams(changes), page: null });
    }

    const filters = $derived(shownFilters(data.bottles, { rank, color, search }));
    const shown = $derived(filterToDrink(data.bottles, filters));
    const choices = $derived(filterChoices(data.bottles, filters));
    const colors = $derived(
        new Map(data.bottles.map(({ definition }) => [definition.colorId, definition]))
    );
    const sort = $derived({ column: sortColumn, direction: sortDirection });
    const wineRows = $derived(sortBottles(groupByWine(shown), sort));
    const bottleRows = $derived(sortBottles(shown, sort));
    const wineCount = $derived(new Set(shown.map(({ definition }) => definition.id)).size);
    const rowCount = $derived(query.view === 'wine' ? wineRows.length : bottleRows.length);
    const shownPage = $derived(clampPage(query.page, rowCount, query.perPage));
    const pageSlice = <T,>(rows: T[]) =>
        rows.slice((shownPage - 1) * query.perPage, shownPage * query.perPage);

    // The selection holds bottles, whatever the view, the filters and the page.
    const selected = new SvelteSet<string>();
    // Where the focus goes once the selection is cleared, in either view
    let selectAllBox = $state<HTMLElement | null>(null);
    const dialogs = new BottleDialogs<Bottle>(selected, () => invalidate(CELLAR));
    let editingBottle = $state<ComponentProps<typeof WineBottleDialog>['editBottle']>(null);
    let showEditDialog = $state(false);

    // A ticked bottle that has left the list is neither counted nor changed.
    const chosen = $derived(data.bottles.filter(({ id }) => selected.has(id)));
    const visible = $derived(
        query.view === 'wine'
            ? pageSlice(wineRows).flatMap((row) => row.bottles)
            : pageSlice(bottleRows)
    );
    const scope = $derived(selectionScope(chosen, shown, visible));

    let reviewing = $state(false);
    let summary = $state<HTMLElement>();

    async function remove(ids: Iterable<string>, next?: HTMLElement | null) {
        for (const id of ids) selected.delete(id);
        await tick();
        if (!chosen.length) selectAllBox?.focus();
        else (next ?? summary)?.focus();
    }

    /** Ticks or unticks these bottles. */
    function select(bottles: Bottle[], on: boolean) {
        for (const { id } of bottles) {
            if (on) selected.add(id);
            else selected.delete(id);
        }
    }

    /** A row's checkbox: it ticks its bottles, or unticks them once all are ticked. */
    const toggle = (bottles: Bottle[]) =>
        select(bottles, !bottles.every(({ id }) => selected.has(id)));

    const views = $derived([
        { value: 'bottle' as const, label: m['drinking.by_bottle']() },
        { value: 'wine' as const, label: m['drinking.by_wine']() }
    ]);

    const rankChoice = (rank: DrinkingRank) => () =>
        change({ rank: filters.rank === rank ? '' : rank });
</script>

<svelte:head>
    <title>{pageTitle(m['drinking.column']())}</title>
    <meta name="description" content={m['drinking.page_subtitle']()} />
</svelte:head>

{#snippet actions(bottle: Bottle)}
    <BottleRowMenu
        {bottle}
        {dialogs}
        onEdit={(bottle) => {
            editingBottle = bottle;
            showEditDialog = true;
        }}
    />
{/snippet}

<div class="flex flex-wrap justify-between items-center gap-4 mb-8">
    <div>
        <h1 class="text-3xl font-bold">{m['drinking.column']()}</h1>
        <p class="text-muted-foreground">{m['drinking.page_subtitle']()}</p>
    </div>
    <BackButton />
</div>

<div class="space-y-4">
    <Card class="py-4">
        <CardContent class="space-y-3 px-4">
            <div class="flex flex-wrap items-end gap-x-6 gap-y-3">
                <div class="w-full space-y-2 sm:w-72">
                    <Label for="to-drink-search">{m['wines.search']()}</Label>
                    <DebouncedInput
                        id="to-drink-search"
                        value={query.search}
                        onChange={(search) => change({ search })}
                        placeholder={m['storage.search_placeholder']()}
                    />
                </div>
                <ChoiceButtons
                    aria-label={m['wines.view']()}
                    class="max-w-full p-0.5"
                    buttonClass="h-auto min-h-7 shrink whitespace-normal px-2"
                    options={views}
                    value={query.view}
                    onchange={(view) => change({ view })}
                />
            </div>
            <div
                class="flex flex-wrap items-center gap-1.5"
                role="group"
                aria-labelledby="to-drink-ranks"
            >
                <span id="to-drink-ranks" class="mr-1 w-20 text-sm text-muted-foreground">
                    {m['drinking.urgency']()}
                </span>
                {#each choices.ranks as { value: rank, count } (rank)}
                    <ToggleChip pressed={filters.rank === rank} onclick={rankChoice(rank)}>
                        <DrinkingMark {rank} size={10} />
                        {countedLabel(rank, count)}
                    </ToggleChip>
                {/each}
            </div>
            <div
                class="flex flex-wrap items-center gap-1.5"
                role="group"
                aria-labelledby="to-drink-colors"
            >
                <span id="to-drink-colors" class="mr-1 w-20 text-sm text-muted-foreground">
                    {m['common.color']()}
                </span>
                {#each choices.colors as { value: color, count } (color)}
                    {@const wine = colors.get(color)!}
                    <ToggleChip
                        pressed={filters.color === color}
                        onclick={() => change({ color: filters.color === color ? '' : color })}
                    >
                        <span
                            class="wine-color size-3 rounded-full border border-(--wine-edge) bg-(--wine)"
                            style={wineColorStyle(wine.colorHex)}
                            aria-hidden="true"
                        ></span>
                        {wine.color}
                        <span class="text-muted-foreground">{count}</span>
                    </ToggleChip>
                {/each}
            </div>
        </CardContent>
    </Card>

    <div class="flex flex-wrap items-center justify-between gap-2">
        <p class="text-sm text-muted-foreground">
            {query.view === 'wine'
                ? m['wines.summary']({ wines: wineCount, bottles: shown.length })
                : m['drinking.bottles_of_wines']({
                      bottles: shown.length,
                      wines: wineCount
                  })}
        </p>
        <PageSizeSelect perPage={query.perPage} />
    </div>

    <BottleSelectionBar
        selection={{ size: chosen.length, clear: () => selected.clear() }}
        focusAfterClear={() => selectAllBox}
        actions={[
            {
                label: m['drinking.window'](),
                icon: CalendarClock,
                run: () => (dialogs.dating = chosen)
            },
            {
                label: m['storage.move_to'](),
                icon: ArrowRightLeft,
                run: () => (dialogs.moving = chosen)
            },
            {
                label: m['admin.change_bottle_availability'](),
                primary: true,
                run: () => (dialogs.status = chosen)
            }
        ]}
    >
        {#snippet details()}
            {#if scope.hidden.size}
                · {m['drinking.hidden_count']({ count: scope.hidden.size })}
            {/if}
            {#if scope.otherPages.size}
                · {m['drinking.other_pages_count']({ count: scope.otherPages.size })}
            {/if}
        {/snippet}
    </BottleSelectionBar>

    {#if chosen.length}
        <details bind:open={reviewing} class="rounded-md border px-3 text-sm">
            <summary bind:this={summary} class="cursor-pointer py-3 font-medium text-primary-text">
                {m['drinking.review_selection']()}
            </summary>
            {#if reviewing}
                <p class="mb-2 text-muted-foreground">{m['drinking.picking_hint']()}</p>
                {#if scope.hidden.size}
                    <Button
                        variant="outline"
                        size="sm"
                        class="mb-2 h-auto whitespace-normal"
                        onclick={() => remove(scope.hidden)}
                    >
                        {m['drinking.remove_hidden']()}
                    </Button>
                {/if}
                <BottlePickingList
                    bottles={chosen}
                    {scope}
                    onRemove={(id, next) => remove([id], next)}
                />
            {/if}
        </details>
    {/if}

    {#if query.view === 'wine'}
        <BottleTable
            bottles={pageSlice(wineRows)}
            columns={[...WINE_ROW_COLUMNS]}
            {sort}
            onSort={({ column, direction }) =>
                showTablePage({ sort: column, dir: direction, page: null })}
            emptyMessage={m['storage.no_bottles_found']()}
            selection={selected}
            rowBottles={(row) => row.bottles}
            selectLabel={(row) => m['drinking.select_bottles']({ count: row.count })}
            onToggle={(row) => toggle(row.bottles)}
            onToggleAll={(on) => select(visible, on)}
            bind:selectAllBox
            linkWine
        />
    {:else}
        <BottleTable
            bottles={visible}
            columns={[...TO_DRINK_COLUMNS]}
            {sort}
            onSort={({ column, direction }) =>
                showTablePage({ sort: column, dir: direction, page: null })}
            emptyMessage={m['storage.no_bottles_found']()}
            selection={selected}
            onToggle={(bottle) => toggle([bottle])}
            onToggleAll={(on) => select(visible, on)}
            bind:selectAllBox
            {actions}
            linkWine
        />
    {/if}

    <Pagination
        page={shownPage}
        perPage={query.perPage}
        total={rowCount}
        onPageChange={(page) => showTablePage({ page })}
    />
</div>

<BottleChangeDialogs {dialogs}>
    {#snippet children(bottles)}
        <BottlePickingList {bottles} {scope} />
    {/snippet}
</BottleChangeDialogs>

<WineBottleDialog bind:open={showEditDialog} editBottle={editingBottle} onSaved={dialogs.saved} />
