<script lang="ts">
    import { SlidersHorizontal, X } from '@lucide/svelte';
    import { Button } from '#lib/components/ui/button/index.js';
    import { page } from '$app/state';
    import { Label } from '#lib/components/ui/label/index.js';
    import * as Select from '#lib/components/ui/select/index.js';
    import SearchableSelect from '#lib/components/forms/SearchableSelect.svelte';
    import DebouncedInput from '#lib/components/wines/DebouncedInput.svelte';
    import { m } from '#lib/paraglide/messages.js';
    import type { ReferencesDTO } from '#lib/shared/dto.js';
    import { sharedNameIds } from '#lib/utils/compare.js';
    import {
        emptyWineFilters,
        type BottleCountMode,
        type VintageMode,
        type WineListQuery
    } from '#lib/utils/wine-filters.js';

    type ReferenceRow = { id: string; name: string };

    /** The search and the filters of the wine list. */
    let {
        query,
        onChange
    }: {
        query: WineListQuery;
        onChange: (changes: Partial<WineListQuery>) => void;
    } = $props();

    function removeFilter(changes: Partial<WineListQuery>) {
        // The button unmounts with its chip. Keep keyboard focus in the search area.
        document.getElementById('search')?.focus();
        onChange(changes);
    }

    // The options of the filters, which the layout loads for every page
    const references: ReferencesDTO = $derived(page.data.references);

    // A region shows its country when another region has its name, as on the statistics page:
    // the filter compares ids, and the two must be told apart to be chosen.
    const regionOptions = $derived.by(() => {
        const shared = sharedNameIds(references.regions, (row) => row.name);
        return references.regions.map((region) => ({
            id: region.id,
            name: shared.has(region.id) ? `${region.name} (${region.countryName})` : region.name
        }));
    });

    // Every filter that offers a list binds the id of the option chosen.
    const referenceFilters = $derived([
        {
            name: 'type',
            label: m['common.type'](),
            options: references.wineTypes,
            placeholder: m['common.all_types'](),
            autoFocus: false
        },
        {
            name: 'color',
            label: m['common.color'](),
            options: references.wineColors,
            placeholder: m['common.all_colors'](),
            autoFocus: false
        },
        {
            name: 'region',
            label: m['common.region'](),
            options: regionOptions,
            placeholder: m['common.all_regions'](),
            autoFocus: true
        },
        {
            name: 'country',
            label: m['common.country'](),
            options: references.countries,
            placeholder: m['common.all_countries'](),
            autoFocus: true
        },
        {
            name: 'origin',
            label: m['common.origin'](),
            options: references.origins,
            placeholder: m['wines.all_origins'](),
            autoFocus: true
        }
    ] satisfies {
        name: 'type' | 'color' | 'region' | 'country' | 'origin';
        label: string;
        options: ReferenceRow[];
        placeholder: string;
        /** Whether focusing the field opens its list. */
        autoFocus: boolean;
    }[]);

    const vintageModes = $derived([
        { value: '', label: m['common.all_vintages']() },
        { value: 'no_vintage', label: m['wines.no_vintage']() },
        { value: 'range', label: m['wines.vintage_range']() }
    ] satisfies { value: VintageMode; label: string }[]);
    const countModes = $derived([
        { value: '', label: m['common.all']() },
        { value: 'none', label: m['wines.no_bottles']() },
        { value: 'exact', label: m['wines.exact_count']() },
        { value: 'at_least', label: m['wines.at_least']() },
        { value: 'less_than', label: m['wines.less_than']() }
    ] satisfies Array<{ value: BottleCountMode; label: string }>);
    const countModeLabel = $derived(
        countModes.find((mode) => mode.value === query.bottles)?.label ?? ''
    );

    let expanded = $state(false);
    const needsCount = $derived(query.bottles && query.bottles !== 'none');

    const active = $derived.by(() => {
        const filters: { key: string; label: string; clear: Partial<WineListQuery> }[] = [];
        const add = (key: string, label: string, value: string, clear: Partial<WineListQuery>) => {
            filters.push({ key, label: m['common.label_value']({ label, value }), clear });
        };

        if (query.search) add('search', m['wines.search'](), query.search, { search: '' });
        for (const { name, label, options } of referenceFilters) {
            const id = query[name];
            if (id)
                add(name, label, options.find((item) => item.id === id)?.name ?? id, {
                    [name]: ''
                });
        }
        if (query.valuation === 'missing') {
            filters.push({
                key: 'valuation',
                label: m['wines.no_price'](),
                clear: { valuation: '' }
            });
        }
        if (query.vintage) {
            const value =
                query.vintage === 'no_vintage'
                    ? m['wines.no_vintage']()
                    : query.from || query.to
                      ? `${query.from || '…'} – ${query.to || '…'}`
                      : m['wines.vintage_range']();
            add('vintage', m['common.vintage'](), value, { vintage: '', from: '', to: '' });
        }
        if (query.bottles) {
            const value = needsCount ? `${countModeLabel} ${query.count || 0}` : countModeLabel;
            add('bottles', m['wines.bottle_count'](), value, {
                bottles: '',
                count: emptyWineFilters.count
            });
        }
        return filters;
    });
</script>

<div class="grid grid-cols-[repeat(auto-fill,minmax(min(13rem,100%),1fr))] gap-4">
    <div class="space-y-2">
        <Label for="search">{m['wines.search']()}</Label>
        <div class="flex items-center gap-2">
            <DebouncedInput
                id="search"
                value={query.search}
                onChange={(search) => onChange({ search })}
                placeholder={m['wines.search_placeholder']()}
            />
            <Button
                variant="outline"
                class="md:hidden px-2"
                aria-expanded={expanded}
                aria-controls="wine-filters"
                onclick={() => (expanded = !expanded)}
            >
                <SlidersHorizontal aria-hidden="true" />
                {active.length
                    ? m['wines.filters_active']({ count: active.length })
                    : m['common.filters']()}
            </Button>
        </div>
    </div>

    <div id="wine-filters" class={expanded ? 'contents' : 'hidden md:contents'}>
        {#each referenceFilters as filter (filter.name)}
            <div class="space-y-2">
                <Label for={filter.name}>{filter.label}</Label>
                <SearchableSelect
                    id={filter.name}
                    bind:value={() => query[filter.name], (id) => onChange({ [filter.name]: id })}
                    options={filter.options}
                    placeholder={filter.placeholder}
                    valueField="id"
                    allowCreate={false}
                    autoFocus={filter.autoFocus}
                />
            </div>
        {/each}

        <div class="space-y-2">
            <Label for="vintage-mode">{m['common.vintage']()}</Label>
            <Select.Root
                type="single"
                value={query.vintage}
                onValueChange={(vintage) => onChange({ vintage: vintage as VintageMode })}
            >
                <Select.Trigger id="vintage-mode" class="w-full">
                    {vintageModes.find((mode) => mode.value === query.vintage)?.label}
                </Select.Trigger>
                <Select.Content>
                    {#each vintageModes as mode (mode.value)}
                        <Select.Item value={mode.value} label={mode.label}>
                            {mode.label}
                        </Select.Item>
                    {/each}
                </Select.Content>
            </Select.Root>
        </div>

        {#if query.vintage === 'range'}
            <div class="space-y-2">
                <Label for="vintage-min">{m['wines.vintage_from']()}</Label>
                <DebouncedInput
                    id="vintage-min"
                    type="number"
                    value={query.from}
                    onChange={(from) => onChange({ from })}
                    placeholder="1990"
                    min="1800"
                    max="2100"
                />
            </div>
            <div class="space-y-2">
                <Label for="vintage-max">{m['wines.vintage_to']()}</Label>
                <DebouncedInput
                    id="vintage-max"
                    type="number"
                    value={query.to}
                    onChange={(to) => onChange({ to })}
                    placeholder="2024"
                    min="1800"
                    max="2100"
                />
            </div>
        {/if}
        <div class="space-y-2">
            <Label for="bottle-count">{m['wines.bottle_count']()}</Label>
            <div class="flex items-center gap-2">
                <Select.Root
                    type="single"
                    value={query.bottles}
                    onValueChange={(bottles) => onChange({ bottles: bottles as BottleCountMode })}
                >
                    <!-- A combobox takes no name from its text: like the sort, it says both -->
                    <Select.Trigger
                        class="min-w-0 grow"
                        id="bottle-count"
                        aria-label={m['wines.bottle_count_value']({ value: countModeLabel })}
                    >
                        {countModeLabel}
                    </Select.Trigger>
                    <Select.Content>
                        {#each countModes as mode (mode.value)}
                            <Select.Item value={mode.value} label={mode.label}>
                                {mode.label}
                            </Select.Item>
                        {/each}
                    </Select.Content>
                </Select.Root>
                {#if needsCount}
                    <DebouncedInput
                        type="number"
                        value={query.count}
                        onChange={(count) => onChange({ count })}
                        min="0"
                        max="999"
                        aria-label={m['wines.bottle_count_number']({ mode: countModeLabel })}
                        class="w-16 shrink-0"
                    />
                {/if}
            </div>
        </div>
    </div>
</div>

{#if active.length}
    <div class="flex flex-wrap items-center gap-2 mt-3">
        {#each active as filter (filter.key)}
            <Button
                variant="secondary"
                size="sm"
                class="max-w-full rounded-full"
                onclick={() => removeFilter(filter.clear)}
                aria-label={m['wines.remove_filter']({ filter: filter.label })}
            >
                <span class="truncate">{filter.label}</span>
                <X aria-hidden="true" />
            </Button>
        {/each}
        <Button variant="link" size="sm" onclick={() => removeFilter(emptyWineFilters)}>
            {m['wines.clear_all']()}
        </Button>
    </div>
{/if}
