<script lang="ts">
    import { onDestroy } from 'svelte';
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
    import type { SavedDefinitionDTO, WineListGroupDTO } from '#lib/shared/dto.js';
    import type { WineFormSource } from '#lib/components/forms/form-sources.js';
    import { loadWinePage } from '#lib/components/wines/wine-page-data.js';
    import { toasts } from '#lib/stores/toast.svelte.js';
    import { invalidate } from '$app/navigation';
    import { CELLAR } from '#lib/shared/dependencies.js';
    import type { PageData } from './$types';

    type WineDialog = {
        mode: 'add' | 'edit' | 'duplicate';
        /** The wine to edit or duplicate; null while it loads. */
        wine: WineFormSource | null;
        imageUrl?: string;
    };

    let { data }: { data: PageData } = $props();

    /** What the wine dialog does: add a wine, or edit or duplicate `wine`. */
    let wineDialog = $state.raw<WineDialog>({ mode: 'add', wine: null });
    let showWineDialog = $state(false);
    let firstBottle = $state(false);

    // The wine that the bottle dialog adds bottles to; without one, the form asks for it.
    let bottleWineId = $state<string>();
    let showBottleDialog = $state(false);

    function openWineDialog(dialog: WineDialog, startWithBottle = false) {
        firstBottle = startWithBottle;
        wineDialog = dialog;
        showWineDialog = true;
    }

    // The form asked for last, until it opens. Clicking anything else, or leaving the page, gives
    // it up: a wine that arrives late must not open its form over something else.
    let asked: object | undefined;
    const giveUp = () => (asked = undefined);
    onDestroy(giveUp);

    /**
     * Runs before the click reaches a button. A mouse released on an item of a menu that it opened
     * by pressing also clicks what is around both: only another control gives the form up. The
     * dialog of a slow answer waits for it, clicked or not.
     */
    function clicked({ target }: MouseEvent) {
        const control = (target as Element).closest('a, button, [role="menuitem"]');
        if (control && !showWineDialog) giveUp();
    }

    /** The list holds only what it shows of a wine: the form needs all of it, as it is now. */
    async function openWineForm(
        mode: 'edit' | 'duplicate',
        { id }: WineListGroupDTO['definition']
    ) {
        const request = (asked = {});
        const loading: WineDialog = { mode, wine: null };
        const loaded = loadWinePage(id);
        // Most answers come at once: the dialog then opens on its form, with the focus in its
        // first field. Only a slow one shows the dialog without it.
        const slow = setTimeout(() => asked === request && openWineDialog(loading), 200);
        const page = await loaded;
        clearTimeout(slow);
        const closed = wineDialog === loading && !showWineDialog;
        if (asked !== request || closed) return;
        if (!page) {
            showWineDialog = false;
            toasts.add(m['wine_form.wine_not_loaded'](), 'error');
            return;
        }
        const { wineDefinition: wine, photos } = page;
        const imageUrl = photos.find(({ imageId }) => imageId === wine.imageId)?.url;
        openWineDialog({ mode, wine, imageUrl });
    }

    function openBottleDialog(wineId?: string) {
        bottleWineId = wineId;
        showBottleDialog = true;
    }

    function requestEditor(action: 'wine' | 'bottle') {
        function start() {
            if (action === 'wine') openWineDialog({ mode: 'add', wine: null });
            else if (data.wines.length === 0) openWineDialog({ mode: 'add', wine: null }, true);
            else openBottleDialog();
        }
        if (auth.isAuthenticated) start();
        else askToLogIn(start);
    }

    // Reloads the list and the shortage count of the navigation.
    async function wineSaved(wine: SavedDefinitionDTO, addBottle: boolean) {
        await invalidate(CELLAR);
        if (addBottle) openBottleDialog(wine.id);
    }
</script>

<svelte:window onclickcapture={clicked} />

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
        onEditWine={(wine) => openWineForm('edit', wine)}
        onDuplicateWine={(wine) => openWineForm('duplicate', wine)}
        onAddBottle={(wine) => openBottleDialog(wine.id)}
    />
{/if}

<WineDefinitionDialog
    {firstBottle}
    bind:open={showWineDialog}
    editDefinition={wineDialog.wine}
    duplicateMode={wineDialog.mode === 'duplicate'}
    loading={wineDialog.mode !== 'add' && !wineDialog.wine}
    imageUrl={wineDialog.imageUrl}
    onSaved={wineSaved}
/>

<WineBottleDialog
    bind:open={showBottleDialog}
    selectedDefinitionId={bottleWineId}
    onSaved={() => invalidate(CELLAR)}
/>
