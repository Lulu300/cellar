<script lang="ts">
    import { pageTitle } from '#lib/components/layout/navigation.js';
    import WineListView from '#lib/components/wines/WineListView.svelte';
    import WineDefinitionDialog from '#lib/components/wines/WineDefinitionDialog.svelte';
    import WineBottleDialog from '#lib/components/bottles/WineBottleDialog.svelte';
    import DrinkSoonBanner from '#lib/components/bottles/DrinkSoonBanner.svelte';
    import { Button } from '#lib/components/ui/button/index.js';
    import { auth } from '#lib/stores/auth.svelte.js';
    import { askToLogIn } from '#lib/components/layout/login-prompt.js';
    import { Grape, ArrowRight } from '@lucide/svelte';
    import { m } from '#lib/paraglide/messages.js';
    import type { SavedDefinitionDTO, WineGroupDTO } from '#lib/shared/dto.js';
    import { invalidate } from '$app/navigation';
    import { CELLAR } from '#lib/shared/dependencies.js';
    import type { PageData } from './$types';

    type Wine = WineGroupDTO['definition'];

    let { data }: { data: PageData } = $props();

    /** What the wine dialog does: add a wine, or edit or duplicate `wine`. */
    let wineDialog = $state.raw<{ mode: 'add' | 'edit' | 'duplicate'; wine: Wine | null }>({
        mode: 'add',
        wine: null
    });
    let showWineDialog = $state(false);
    let firstBottle = $state(false);

    // The wine that the bottle dialog adds bottles to; without one, the form asks for it.
    let bottleWineId = $state<string>();
    let showBottleDialog = $state(false);

    function openWineDialog(
        mode: 'add' | 'edit' | 'duplicate',
        wine: Wine | null = null,
        startWithBottle = false
    ) {
        firstBottle = startWithBottle;
        wineDialog = { mode, wine };
        showWineDialog = true;
    }

    function openBottleDialog(wineId?: string) {
        bottleWineId = wineId;
        showBottleDialog = true;
    }

    function requestEditor(action: 'wine' | 'bottle') {
        function start() {
            if (action === 'wine') openWineDialog('add');
            else if (data.wines.length === 0) openWineDialog('add', null, true);
            else openBottleDialog();
        }
        if (auth.isAuthenticated) start();
        else askToLogIn(start);
    }

    // Reloads the list, the image URLs for a new image, and the shortage count of the navigation.
    async function wineSaved(wine: SavedDefinitionDTO, addBottle: boolean) {
        await invalidate(CELLAR);
        if (addBottle) openBottleDialog(wine.id);
    }
</script>

<svelte:head>
    <title>{pageTitle(m['navigation.my_wines']())}</title>
    <meta name="description" content={m['wines.subtitle']()} />
</svelte:head>

<div class="flex flex-wrap justify-between items-center gap-4 mb-8">
    <div>
        <h1 class="text-3xl font-bold">{m['wines.title']()}</h1>
        <p class="text-muted-foreground">{m['wines.subtitle']()}</p>
    </div>

    <div class="flex flex-wrap gap-2">
        <Button
            onclick={() => requestEditor('wine')}
            variant={auth.isAuthenticated ? 'default' : 'outline'}
        >
            {m['forms.add_wine']()}
        </Button>
        <Button onclick={() => requestEditor('bottle')} variant="outline">
            {m['common.add_bottle']()}
        </Button>
    </div>
</div>

<DrinkSoonBanner summary={data.toDrink} />

{#if data.wines.length === 0}
    <section
        class="mx-auto flex max-w-xl flex-col items-center gap-4 rounded-xl border bg-card px-5 py-10 text-center sm:py-14"
        aria-labelledby="empty-cellar"
    >
        <div class="rounded-full bg-primary/10 p-4 text-primary-text">
            <Grape class="size-8" aria-hidden="true" />
        </div>
        <div class="space-y-2">
            <h2 id="empty-cellar" class="text-xl font-semibold">{m['wines.empty_cellar']()}</h2>
            <p class="max-w-sm text-sm text-muted-foreground">{m['wines.first_steps']()}</p>
        </div>
        <Button class="h-auto max-w-full whitespace-normal" onclick={() => requestEditor('bottle')}>
            {m['wines.start_cellar']()}
            <ArrowRight class="size-4 shrink-0" aria-hidden="true" />
        </Button>
        {#if auth.isAuthenticated}
            <a class="text-sm text-primary-text underline underline-offset-4" href="/admin/backups">
                {m['wines.import_existing']()}
            </a>
        {/if}
    </section>
{:else}
    <WineListView
        wineList={data.wines}
        imageUrls={data.imageUrls}
        onEditWine={(wine) => openWineDialog('edit', wine)}
        onDuplicateWine={(wine) => openWineDialog('duplicate', wine)}
        onAddBottle={(wine) => openBottleDialog(wine.id)}
    />
{/if}

<WineDefinitionDialog
    {firstBottle}
    bind:open={showWineDialog}
    editDefinition={wineDialog.wine}
    duplicateMode={wineDialog.mode === 'duplicate'}
    imageUrl={wineDialog.wine?.imageId ? data.imageUrls.get(wineDialog.wine.imageId) : undefined}
    onSaved={wineSaved}
/>

<WineBottleDialog
    bind:open={showBottleDialog}
    selectedDefinitionId={bottleWineId}
    onSaved={() => invalidate(CELLAR)}
/>
