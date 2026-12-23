<script lang="ts">
    import { onDestroy, untrack } from 'svelte';
    import { enhance } from '$app/forms';
    import { page } from '$app/state';
    import { m } from '#lib/paraglide/messages.js';
    import { Button } from '#lib/components/ui/button/index.js';
    import { DialogFooter } from '#lib/components/ui/dialog/index.js';
    import { Input } from '#lib/components/ui/input/index.js';
    import FormField from '#lib/components/forms/FormField.svelte';
    import ImagePicker from '#lib/components/forms/ImagePicker.svelte';
    import LongTextarea from '#lib/components/forms/LongTextarea.svelte';
    import SearchableSelect from '#lib/components/forms/SearchableSelect.svelte';
    import { FormAction } from '#lib/components/forms/form-action.svelte.js';
    import { FormImage } from '#lib/components/forms/form-image.svelte.js';
    import type { ThisOpening } from '#lib/components/layout/dialog-openings.svelte.js';
    import type { ProducerDTO, ReferencesDTO } from '#lib/shared/dto.js';
    import { producerFromForm, producerSchema } from '#lib/shared/schemas/producer.js';

    type Producer = Pick<
        ProducerDTO,
        'id' | 'name' | 'countryId' | 'regionId' | 'website' | 'contact' | 'description' | 'imageId'
    >;

    /** The fields of a producer, new or `producer` edited, as they are when the dialog opens. */
    let {
        producer,
        imageUrl,
        thisOpening,
        onSaved,
        onCancel
    }: {
        producer: Producer | null;
        /** The URL of the photo of `producer`. */
        imageUrl?: string;
        /** Notes the opening of its dialog when a save starts. */
        thisOpening: ThisOpening;
        /** The producer saved, and whether the dialog is still open since. */
        onSaved: (producer: ProducerDTO, stillOpen: boolean) => void;
        onCancel: () => void;
    } = $props();

    const formId = $props.id();
    const initial = untrack(() => producer);
    const references: ReferencesDTO = $derived(page.data.references);

    const countryOf = (region: string) =>
        references.regions.find(({ id }) => id === region)?.countryId;

    let regionId = $state(initial?.regionId ?? '');
    // That of the region first, which may have moved to another country since
    let countryId = $state(untrack(() => countryOf(regionId)) ?? initial?.countryId ?? '');

    // The regions of the country chosen
    const regions = $derived(
        countryId
            ? references.regions.filter((region) => region.countryId === countryId)
            : references.regions
    );

    /** Clears the region that is not in the country chosen. */
    function chooseCountry(id: string) {
        countryId = id;
        if (countryOf(regionId) !== id) regionId = '';
    }

    /** A region chosen first gives its country. */
    function chooseRegion(id: string) {
        regionId = id;
        countryId = countryOf(id) ?? countryId;
    }

    const image = new FormImage(
        initial?.imageId,
        untrack(() => imageUrl)
    );
    onDestroy(() => image.close());

    const save = new FormAction<{ producer: ProducerDTO }>({
        dialog: {
            action: initial ? m['producers.edit']() : m['producers.add'](),
            thisOpening: () => thisOpening()
        },
        read: producerFromForm,
        schema: () => producerSchema,
        beforeSend: image.upload,
        onSaved: ({ producer }, _, stillOpen) => {
            image.saved(producer.imageId);
            onSaved(producer, stillOpen);
        },
        onSettled: () => image.endSave()
    });
    const errors = $derived(save.errors);
</script>

<form
    id={formId}
    method="POST"
    action={initial ? '/producers?/updateProducer' : '/producers?/createProducer'}
    novalidate
    use:enhance={save.submit}
    {@attach save.lock}
    oninput={save.forget}
    class="space-y-4 px-1"
>
    {#if initial}
        <input type="hidden" name="id" value={initial.id} />
    {/if}

    <FormField label="{m['producers.name']()} *" id="{formId}-name" error={errors.name}>
        <Input
            id="{formId}-name"
            name="name"
            value={initial?.name ?? ''}
            placeholder={m['placeholders.producer_example']()}
        />
    </FormField>

    <div class="grid gap-4 sm:grid-cols-2">
        <FormField label={m['common.country']()} error={errors.countryId}>
            <SearchableSelect
                name="countryId"
                bind:value={() => countryId, chooseCountry}
                options={references.countries}
                placeholder={m['placeholders.search_countries']()}
                valueField="id"
            />
        </FormField>
        <FormField label={m['common.region']()} error={errors.regionId}>
            <SearchableSelect
                name="regionId"
                bind:value={() => regionId, chooseRegion}
                options={regions}
                placeholder={m['placeholders.search_regions']()}
                valueField="id"
            />
        </FormField>
    </div>

    <FormField label={m['common.website']()} id="{formId}-website" error={errors.website}>
        <Input
            id="{formId}-website"
            name="website"
            type="url"
            value={initial?.website ?? ''}
            placeholder={m['placeholders.website_example']()}
        />
    </FormField>

    <FormField label={m['producers.contact']()} id="{formId}-contact" error={errors.contact}>
        <LongTextarea
            id="{formId}-contact"
            name="contact"
            value={initial?.contact ?? ''}
            placeholder={m['producers.contact_placeholder']()}
            rows={3}
        />
    </FormField>

    <FormField
        label={m['common.description']()}
        id="{formId}-description"
        error={errors.description}
    >
        <LongTextarea
            id="{formId}-description"
            name="description"
            value={initial?.description ?? ''}
            placeholder={m['producers.description_placeholder']()}
            rows={4}
        />
    </FormField>

    <ImagePicker
        label={m['producers.photo']()}
        bind:imageId={image.id}
        bind:file={image.file}
        bind:previewUrl={image.previewUrl}
    />
</form>

<DialogFooter class="gap-2">
    <Button type="button" variant="outline" onclick={onCancel}>{m['common.cancel']()}</Button>
    <Button type="submit" form={formId} disabled={save.pending !== null}>
        {save.pending === '' ? m['forms.saving']() : m['common.save']()}
    </Button>
</DialogFooter>
