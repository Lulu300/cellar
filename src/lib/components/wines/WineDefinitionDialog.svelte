<script lang="ts" module>
    import type { Component, ComponentProps } from 'svelte';
    import type WineDefinitionForm from '#lib/components/forms/WineDefinitionForm.svelte';

    type FormComponent = Component<ComponentProps<typeof WineDefinitionForm>>;
    let cachedForm: FormComponent | null = null;
</script>

<script lang="ts">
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
    import type { WineDraft, WineFormSource } from '#lib/components/forms/form-sources.js';
    import type { SavedDefinitionDTO } from '#lib/shared/dto.js';

    /** Creates a wine, from scratch or from `draft`, duplicates `editDefinition` or edits it. */
    let {
        open = $bindable(false),
        editDefinition = null,
        draft,
        duplicateMode = false,
        firstBottle = false,
        loading = false,
        imageUrl,
        onSaved
    }: {
        open?: boolean;
        editDefinition?: WineFormSource | null;
        draft?: WineDraft;
        duplicateMode?: boolean;
        firstBottle?: boolean;
        /** The wine to edit or duplicate is on its way: the form waits for it. */
        loading?: boolean;
        /** The URL of the image of `editDefinition` or `draft`, for its preview. */
        imageUrl?: string;
        /**
         * Called with the wine saved, and whether to add a bottle to it. The dialog has closed, but
         * may show another wine since, if it was closed before the answer came: no bottle then.
         */
        onSaved: (definition: SavedDefinitionDTO, addBottle: boolean) => void;
    } = $props();

    const thisOpening = trackOpenings(() => open);

    let Form = $state.raw<FormComponent | null>(cachedForm);

    $effect(() => {
        if (!open || Form) return;
        let cancelled = false;
        void import('#lib/components/forms/WineDefinitionForm.svelte')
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

    let content = $state<HTMLElement | null>(null);

    /**
     * The dialog puts the focus in the first field when it opens. A form that arrives later, after
     * a slow answer or its own code, takes it from the close button, the only control until then.
     */
    function focusFirstField(form: HTMLElement) {
        if (content?.contains(document.activeElement)) {
            form.querySelector<HTMLElement>('input:not([type="hidden"])')?.focus();
        }
    }

    function saved(definition: SavedDefinitionDTO, addBottle: boolean, stillOpen: boolean) {
        if (stillOpen) open = false;
        onSaved(definition, addBottle && stillOpen);
    }
</script>

<Dialog bind:open>
    <DialogContent bind:ref={content} class="max-h-[90vh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
            <DialogTitle>
                {#if duplicateMode}
                    {m['forms.duplicate_wine']()}
                {:else if editDefinition || loading}
                    {m['forms.edit_wine']()}
                {:else}
                    {m['forms.add_wine']()}
                {/if}
            </DialogTitle>
        </DialogHeader>
        <!-- Mounted at each opening: the form starts from the wine as it is then. -->
        {#if loading}
            <p role="status">{m['admin.loading']()}</p>
        {:else if Form}
            <div class="contents" {@attach focusFirstField}>
                <Form
                    wine={editDefinition}
                    {draft}
                    duplicate={duplicateMode}
                    {firstBottle}
                    {imageUrl}
                    {thisOpening}
                    onSaved={saved}
                    onCancel={() => (open = false)}
                />
            </div>
        {/if}
    </DialogContent>
</Dialog>
