<script lang="ts">
    import FormField from '#lib/components/forms/FormField.svelte';
    import LongTextarea from '#lib/components/forms/LongTextarea.svelte';
    import { Input } from '#lib/components/ui/input/index.js';
    import { m } from '#lib/paraglide/messages.js';

    /** The note and the quantity of a wish, last in the form that adds one and in its dialog. */
    let {
        note = $bindable(),
        quantity = $bindable(),
        quantityClass
    }: {
        note: string;
        /** A number input binds a number, or null once emptied. */
        quantity: number | null;
        /** The width of the quantity, when not the whole form's. */
        quantityClass?: string;
    } = $props();

    const id = $props.id();
</script>

<FormField label={m['common.notes']()} id="{id}-note">
    <LongTextarea id="{id}-note" bind:value={note} rows={3} />
</FormField>
<FormField label={m['wishlist.quantity']()} id="{id}-quantity" hint={m['wishlist.quantity_hint']()}>
    <Input
        id="{id}-quantity"
        bind:value={quantity}
        type="number"
        min="1"
        max="10000"
        step="1"
        inputmode="numeric"
        class={quantityClass}
    />
</FormField>
