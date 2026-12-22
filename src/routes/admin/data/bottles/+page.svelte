<script lang="ts">
    import { onDestroy } from 'svelte';
    import { beforeNavigate } from '$app/navigation';
    import { page } from '$app/state';
    import { pageTitle } from '#lib/components/layout/navigation.js';
    import { m } from '#lib/paraglide/messages.js';
    import { Badge } from '#lib/components/ui/badge/index.js';
    import EntityListPanel from '#lib/components/admin/EntityListPanel.svelte';
    import FilterSelect from '#lib/components/admin/FilterSelect.svelte';
    import { confirm } from '#lib/components/layout/confirm.svelte.js';
    import { BottleCollection } from '#lib/components/admin/bottle-collection.svelte.js';
    import { bottleLabel } from '#lib/components/admin/wine-labels.js';
    import { availabilityLabel } from '#lib/components/bottles/availability.js';
    import { BottleAvailability } from '#lib/shared/bottle-availability.js';
    import { errorMessage } from '#lib/api/client.js';
    import { toasts } from '#lib/stores/toast.svelte.js';
    import type { PageProps } from './$types';

    let { data }: PageProps = $props();

    type AdminBottle = PageProps['data']['items'][number];

    const collection = new BottleCollection<AdminBottle>(() => data);
    // After a reload of the data too, so that a link to this page changes the controls.
    $effect(() => collection.follow(data.query));
    // Before leaving: a search passed on during the navigation would cancel it.
    beforeNavigate(({ to }) => {
        if (to?.route.id !== page.route.id) collection.stop();
    });
    // SvelteKit does not call it for a redirect, nor while a search is loading.
    onDestroy(() => collection.stop());

    function clearFilters() {
        collection.filter({ format: '', vintage: '', availability: '' });
    }

    async function remove(bottle: AdminBottle) {
        const name = bottleLabel(bottle);
        if (!(await confirm({ message: m['admin.confirm_delete_bottle']({ name }) }))) {
            return;
        }
        try {
            await collection.remove(bottle.id);
            toasts.add(m['toast.wine_bottle_deleted'](), 'success');
        } catch (error) {
            toasts.add(errorMessage(error), 'error');
        }
    }
</script>

<svelte:head>
    <title>{pageTitle(m['admin.wine_bottles'](), m['admin.title']())}</title>
</svelte:head>

<EntityListPanel
    {collection}
    title={m['admin.wine_bottles']()}
    searchPlaceholder={m['placeholders.search_bottles']()}
    onDelete={remove}
    onClearFilters={clearFilters}
>
    {#snippet filters()}
        <FilterSelect
            bind:value={() => collection.filters.format, (format) => collection.filter({ format })}
            allLabel={m['admin.all_formats']()}
            options={data.references.wineFormats.map((format) => ({
                value: format.id,
                label: format.name
            }))}
        />
        <FilterSelect
            bind:value={
                () => collection.filters.vintage, (vintage) => collection.filter({ vintage })
            }
            allLabel={m['common.all_vintages']()}
            options={data.vintages.map((year) => ({ value: String(year), label: String(year) }))}
        />
        <FilterSelect
            bind:value={
                () => collection.filters.availability,
                (availability) => collection.filter({ availability })
            }
            allLabel={m['admin.all_availability']()}
            options={Object.values(BottleAvailability).map((availability) => ({
                value: availability,
                label: availabilityLabel(availability)
            }))}
        />
    {/snippet}
    {#snippet entry(bottle)}
        <div class="flex flex-wrap items-center gap-2">
            {#if bottle.producer}<Badge variant="outline">{bottle.producer}</Badge>{/if}
            <span class="font-medium">{bottleLabel(bottle)}</span>
        </div>
        <p class="text-sm text-muted-foreground">
            {bottle.appellationName}, {bottle.regionName}, {bottle.countryName}
        </p>
        <p class="text-sm text-muted-foreground">
            {[bottle.formatName, availabilityLabel(bottle.availability), bottle.originName]
                .filter(Boolean)
                .join(' • ')}
        </p>
        <p class="flex flex-wrap gap-x-4 text-sm text-muted-foreground">
            {#if bottle.barcode}
                <span>
                    <strong>{m['common.label']({ label: m['common.barcode']() })}</strong>
                    {bottle.barcode}
                </span>
            {/if}
            <!-- A drunk bottle keeps the case it was in, but is no longer there -->
            {#if bottle.storageCaseName && bottle.availability !== BottleAvailability.CONSUMED}
                <span>
                    <strong>{m['common.label']({ label: m['common.location']() })}</strong>
                    {bottle.storageCaseName}
                </span>
            {/if}
        </p>
    {/snippet}
</EntityListPanel>
