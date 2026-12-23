<script lang="ts" module>
    import type { Component, ComponentProps } from 'svelte';
    import type ProducerForm from './ProducerForm.svelte';

    type FormComponent = Component<ComponentProps<typeof ProducerForm>>;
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
    import type { ProducerDTO } from '#lib/shared/dto.js';

    /** Adds a producer, or edits `producer`. */
    let {
        open = $bindable(false),
        producer = null,
        imageUrl,
        onSaved
    }: {
        open?: boolean;
        producer?: ComponentProps<typeof ProducerForm>['producer'];
        imageUrl?: string;
        /**
         * Called once the dialog has closed on the producer saved, or was closed before the answer
         * came (`late`), which a toast then says.
         */
        onSaved: (producer: ProducerDTO, late: boolean) => void;
    } = $props();

    const thisOpening = trackOpenings(() => open);

    let Form = $state.raw<FormComponent | null>(cachedForm);

    $effect(() => {
        if (!open || Form) return;
        let cancelled = false;
        void import('./ProducerForm.svelte')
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

    function saved(saved: ProducerDTO, stillOpen: boolean) {
        if (stillOpen) open = false;
        onSaved(saved, !stillOpen);
    }
</script>

<Dialog bind:open>
    <DialogContent class="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
            <DialogTitle>{producer ? m['producers.edit']() : m['producers.add']()}</DialogTitle>
        </DialogHeader>
        <!-- Mounted at each opening: the form starts from the producer as it is then. -->
        {#if Form}
            <Form
                {producer}
                {imageUrl}
                {thisOpening}
                onSaved={saved}
                onCancel={() => (open = false)}
            />
        {/if}
    </DialogContent>
</Dialog>
