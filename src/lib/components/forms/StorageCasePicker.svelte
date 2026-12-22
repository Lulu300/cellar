<script lang="ts">
    import { onMount } from 'svelte';
    import { X } from '@lucide/svelte';
    import { m } from '#lib/paraglide/messages.js';
    import { formatNumber } from '#lib/utils/format.js';
    import { Button } from '#lib/components/ui/button/index.js';
    import { Input } from '#lib/components/ui/input/index.js';
    import type { CaseAllocation } from '#lib/shared/schemas/bottle.js';
    import { CaseLoads } from './case-loads.svelte.js';
    import CaseLoadRow from './CaseLoadRow.svelte';
    import FormField from './FormField.svelte';
    import OptionSelect from './OptionSelect.svelte';
    import SearchableSelect from './SearchableSelect.svelte';

    /** A single case, or an editable split for a purchase of several available bottles. */
    let {
        storageCaseId = $bindable(''),
        invalidSplit = $bindable(false),
        quantity,
        existing,
        error,
        onChange
    }: {
        storageCaseId?: string;
        invalidSplit?: boolean;
        quantity: number;
        existing: string[];
        error?: string;
        onChange: () => void;
    } = $props();

    let loads = $state(new CaseLoads());
    let refreshing = $state(false);
    onMount(() => loads.load());
    const chosen = $derived(loads.find(storageCaseId));
    const available = $derived(loads.cases.filter((row) => loads.free(row) > 0));
    const space = $derived(available.reduce((total, row) => total + loads.free(row), 0));

    let split = $state(false);
    let rows = $state<CaseAllocation[]>([]);
    const splitting = $derived(split && quantity > 1);
    const assigned = $derived(rows.reduce((sum, row) => sum + (row.quantity ?? 0), 0));
    const remaining = $derived(
        available.filter(({ id }) => !rows.some((row) => row.caseId === id))
    );
    const wrongCount = (count: number, free: number) =>
        !Number.isInteger(count) || count < 1 || count > free;

    $effect.pre(() => {
        invalidSplit =
            splitting &&
            (refreshing ||
                assigned !== quantity ||
                rows.length < 2 ||
                rows.some((row) => wrongCount(row.quantity, loads.free(loads.find(row.caseId)!))));
    });

    function suggest() {
        split = true;
        rows = loads.suggest(quantity, storageCaseId, existing);
        onChange();
    }

    async function refresh() {
        refreshing = true;
        const fresh = new CaseLoads();
        if (await fresh.load()) {
            loads = fresh;
            if (!fresh.find(storageCaseId)) storageCaseId = '';
            suggest();
        }
        refreshing = false;
    }

    function add(caseId: string) {
        const target = remaining.find((row) => row.id === caseId);
        if (!target) return;
        rows.push({
            caseId,
            quantity: Math.min(loads.free(target), Math.max(1, quantity - assigned))
        });
        onChange();
    }
</script>

{#if splitting}
    <input type="hidden" name="allocations" value={JSON.stringify(rows)} />
    <fieldset class="space-y-3 rounded-lg border p-3" disabled={refreshing}>
        <legend class="px-1 text-sm font-medium">{m['forms.split_cases']()}</legend>
        {#each rows as row (row.caseId)}
            {@const storageCase = loads.find(row.caseId)!}
            {@const free = loads.free(storageCase)}
            {@const invalid = wrongCount(row.quantity, free)}
            <div class="flex items-center gap-2">
                <label class="flex min-w-0 flex-1 items-center gap-2 text-sm">
                    <span class="min-w-0 flex-1 wrap-anywhere">
                        <span class="block font-medium">{storageCase.name}</span>
                        {#if invalid}
                            <span class="text-xs text-destructive">
                                {m['storage.capacity_between']({
                                    min: formatNumber(1),
                                    max: formatNumber(free)
                                })}
                            </span>
                        {:else}
                            <span class="text-xs text-muted-foreground">
                                {m['forms.split_places']({ free, left: free - row.quantity })}
                            </span>
                        {/if}
                    </span>
                    <Input
                        type="number"
                        inputmode="numeric"
                        min={1}
                        max={free}
                        class="w-20"
                        aria-invalid={invalid || !!error}
                        bind:value={row.quantity}
                        oninput={onChange}
                    />
                </label>
                <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={m['storage.remove_case']({ name: storageCase.name })}
                    onclick={() => {
                        rows = rows.filter((item) => item.caseId !== row.caseId);
                        onChange();
                    }}
                >
                    <X aria-hidden="true" />
                </Button>
            </div>
        {/each}
        {#if remaining.length && rows.length < quantity}
            {#key rows.length}
                <OptionSelect
                    value=""
                    options={remaining.map((row) => ({
                        value: row.id,
                        label: m['common.label_value']({
                            label: row.name,
                            value: m['common.places_free']({ count: loads.free(row) })
                        })
                    }))}
                    placeholder={m['storage.add_case']()}
                    aria-label={m['storage.add_case']()}
                    onValueChange={add}
                />
            {/key}
        {/if}
        <div class="text-sm" aria-live="polite" class:text-destructive={invalidSplit || !!error}>
            {m['forms.split_progress']({ count: assigned, total: quantity })}
            {#if error}
                <p>{error}</p>
            {:else if space < quantity}
                <p>{m['forms.split_shortage']()}</p>
            {:else if rows.length < 2}
                <p>{m['forms.split_minimum']()}</p>
            {/if}
        </div>
        <div class="flex flex-wrap gap-2">
            <Button type="button" variant="outline" size="sm" onclick={refresh}>
                {m['forms.split_refresh']()}
            </Button>
            <Button
                type="button"
                variant="ghost"
                size="sm"
                onclick={() => {
                    split = false;
                    onChange();
                }}
            >
                {m['forms.single_case']()}
            </Button>
        </div>
    </fieldset>
{:else}
    <FormField
        label={m['forms.storage_case']()}
        {error}
        hint={chosen ? undefined : m['forms.storage_location_tracking']()}
    >
        <SearchableSelect
            name="storageCaseId"
            bind:value={storageCaseId}
            options={loads.cases}
            placeholder={m['forms.search_storage_cases']()}
            isLoading={loads.loading}
            valueField="id"
            autoFocus={false}
        />
        {#if chosen}
            {@const used = loads.used(chosen.id)}
            <CaseLoadRow title={chosen.name} count={used} {used} capacity={chosen.capacity} />
        {/if}
        {#if quantity > 1 && available.length >= 2}
            <Button type="button" variant="outline" size="sm" onclick={suggest}>
                {m['forms.split_cases']()}
            </Button>
        {/if}
    </FormField>
{/if}
