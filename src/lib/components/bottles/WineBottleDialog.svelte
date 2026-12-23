<script lang="ts" module>
    import type { Component, ComponentProps } from 'svelte';
    import type WineBottleForm from '#lib/components/forms/WineBottleForm.svelte';

    type FormComponent = Component<ComponentProps<typeof WineBottleForm>>;
    let cachedForm: FormComponent | null = null;
</script>

<script lang="ts">
    import { untrack } from 'svelte';
    import { page } from '$app/state';
    import { m } from '#lib/paraglide/messages.js';
    import { errorMessage } from '#lib/api/client.js';
    import { trackOpenings } from '#lib/components/layout/dialog-openings.svelte.js';
    import { toasts } from '#lib/stores/toast.svelte.js';
    import {
        Dialog,
        DialogContent,
        DialogHeader,
        DialogTitle
    } from '#lib/components/ui/dialog/index.js';
    import type { BottleFormSource } from '#lib/components/forms/form-sources.js';
    import { addsBottles, offerToRemoveBought } from '#lib/components/wishlist/wishes.js';
    import type { BottleDTO } from '#lib/shared/dto.js';

    /** Adds bottles, of the wine `selectedDefinitionId` when given, duplicates `editBottle` or edits it. */
    let {
        open = $bindable(false),
        selectedDefinitionId,
        editBottle = null,
        duplicateMode = false,
        onSaved
    }: {
        open?: boolean;
        selectedDefinitionId?: string;
        editBottle?: BottleFormSource | null;
        duplicateMode?: boolean;
        /**
         * Called after each save, with whether the dialog stays open for another bottle: it
         * closes itself otherwise, unless it was closed before the answer came.
         */
        onSaved: (addAnother: boolean) => void;
    } = $props();

    const thisOpening = trackOpenings(() => open);

    let Form = $state.raw<FormComponent | null>(cachedForm);

    $effect(() => {
        if (!open || Form) return;
        let cancelled = false;
        void import('#lib/components/forms/WineBottleForm.svelte')
            .then((module) => {
                if (cancelled) return;
                cachedForm = module.default;
                Form = module.default;
            })
            .catch((error) => {
                if (cancelled) return;
                toasts.add(errorMessage(error), 'error');
                open = false;
            });
        return () => {
            cancelled = true;
        };
    });

    // A new form for each bottle added in a row
    let formKey = $state(0);

    // The wines of the bottles added since the dialog opened, by a save or a duplicate: once it
    // closes, after the last save or a cancel, those on the wishlist are offered for removal. A
    // page left with the dialog open asks nothing: leaving a page cancels its questions
    // (ConfirmDialog).
    let addedTo: string[] = [];

    function saved(bottles: BottleDTO[], addAnother: boolean, stillOpen: boolean) {
        // Closed before the answer came, it may show another bottle by now, and a question would
        // come out of nowhere: the form has said in a toast that the bottle is saved.
        if (!stillOpen) return onSaved(false);
        if (addsBottles(!!editBottle, duplicateMode)) {
            addedTo.push(...bottles.map((bottle) => bottle.definitionId));
        }
        if (addAnother) formKey++;
        else open = false;
        onSaved(addAnother);
    }

    $effect(() => {
        if (open || addedTo.length === 0) return;
        const wines = addedTo;
        addedTo = [];
        void untrack(() => offerToRemoveBought(wines, page.data.wishedWines));
    });
</script>

<Dialog bind:open>
    <DialogContent class="max-h-[90vh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
            <DialogTitle>
                {#if duplicateMode}
                    {m['forms.duplicate_wine_bottle']()}
                {:else if editBottle}
                    {m['forms.edit_wine_bottle']()}
                {:else}
                    {m['forms.add_wine_bottle']()}
                {/if}
            </DialogTitle>
        </DialogHeader>
        <!-- Mounted at each opening, and again after each bottle added in a row. -->
        {#if Form}
            {#key formKey}
                <Form
                    bottle={editBottle}
                    duplicate={duplicateMode}
                    definitionId={selectedDefinitionId}
                    {thisOpening}
                    onSaved={saved}
                    onCancel={() => (open = false)}
                />
            {/key}
        {/if}
    </DialogContent>
</Dialog>
