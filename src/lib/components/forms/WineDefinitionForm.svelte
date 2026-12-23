<script lang="ts">
    import { onDestroy, untrack } from 'svelte';
    import { enhance } from '$app/forms';
    import { page } from '$app/state';
    import { m } from '#lib/paraglide/messages.js';
    import { Button } from '#lib/components/ui/button/index.js';
    import { DialogFooter } from '#lib/components/ui/dialog/index.js';
    import { Input } from '#lib/components/ui/input/index.js';
    import SearchableSelect from '#lib/components/forms/SearchableSelect.svelte';
    import type { ThisOpening } from '#lib/components/layout/dialog-openings.svelte.js';
    import type { ReferencesDTO, SavedDefinitionDTO } from '#lib/shared/dto.js';
    import { wineDefinitionSchema, wineFromForm } from '#lib/shared/schemas/wine.js';
    import { formatInputNumber } from '#lib/utils/format.js';
    import { FormAction } from './form-action.svelte.js';
    import { FormImage } from './form-image.svelte.js';
    import FormField from './FormField.svelte';
    import LongTextarea from './LongTextarea.svelte';
    import ImagePicker from './ImagePicker.svelte';
    import LocationPicker from './LocationPicker.svelte';
    import { createReference } from './references.js';
    import type { WineDraft, WineFormSource } from './form-sources.js';

    /**
     * The fields of a wine, created from scratch, from a `draft` (a wish of the wishlist) or from
     * `wine` (duplicated), or `wine` edited. It starts from them as they are when the dialog opens:
     * the page data that a new reference reloads does not reset it.
     */
    let {
        wine,
        draft,
        duplicate,
        firstBottle = false,
        imageUrl,
        thisOpening,
        onSaved,
        onCancel
    }: {
        wine: WineFormSource | null;
        /** The name and the photo of a new wine. */
        draft?: WineDraft;
        duplicate: boolean;
        firstBottle?: boolean;
        /** The URL of the image of `wine` or `draft`. */
        imageUrl?: string;
        /** Notes the opening of its dialog when a save starts. */
        thisOpening: ThisOpening;
        /**
         * The wine saved, whether the user asked to add a bottle of it next, and whether the dialog
         * is still open since.
         */
        onSaved: (definition: SavedDefinitionDTO, addBottle: boolean, stillOpen: boolean) => void;
        onCancel: () => void;
    } = $props();

    const formId = $props.id();
    const initial: Partial<WineFormSource> | null = untrack(() => wine ?? draft ?? null);
    const editedId = untrack(() => (duplicate ? undefined : wine?.id));

    const references: ReferencesDTO = $derived(page.data.references);

    let producerId = $state(initial?.producerId ?? '');
    let appellationId = $state(initial?.appellationId ?? '');
    let typeId = $state(initial?.typeId ?? '');
    let colorId = $state(initial?.colorId ?? '');
    let classificationId = $state(initial?.classificationId ?? '');

    const image = new FormImage(
        initial?.imageId,
        untrack(() => imageUrl)
    );
    onDestroy(() => image.close());

    const action = editedId
        ? m['forms.update_wine']()
        : untrack(() => duplicate)
          ? m['forms.duplicate_wine']()
          : m['forms.save_wine']();

    const save = new FormAction<{ definition: SavedDefinitionDTO }>({
        dialog: { action, thisOpening: () => thisOpening() },
        read: wineFromForm,
        schema: () => wineDefinitionSchema,
        beforeSend: image.upload,
        onSaved: ({ definition }, submitter, stillOpen) => {
            image.saved(definition.imageId);
            onSaved(
                definition,
                firstBottle || (submitter as HTMLButtonElement | null)?.value === 'addBottle',
                stillOpen
            );
        },
        onSettled: () => image.endSave()
    });
    const errors = $derived(save.errors);

    const createProducer = (name: string) => createReference('/api/producers', { name });
    const createType = (name: string) => createReference('/api/wine-types', { name });
    const createColor = (name: string) => createReference('/api/wine-colors', { name });
    const createClassification = (name: string) =>
        createReference('/api/wine-classifications', { name });
</script>

<form
    id={formId}
    method="POST"
    action={editedId ? '/wines?/updateWine' : '/wines?/createWine'}
    novalidate
    use:enhance={save.submit}
    {@attach save.lock}
    oninput={save.forget}
    class="space-y-4 px-1"
>
    {#if !wine && !firstBottle}
        <!-- Enter presses the first submit button of the form: this one saves as the main button
             does, which comes after « Save & add bottle ». -->
        <button type="submit" hidden aria-hidden="true" disabled={save.pending !== null}></button>
    {/if}
    {#if editedId}
        <input type="hidden" name="id" value={editedId} />
    {/if}
    {#each initial?.grapeVarieties ?? [] as grape, index (index)}
        <input type="hidden" name="grapeVarieties" value={grape} />
    {/each}

    <div class="grid gap-4 sm:grid-cols-2">
        <FormField label="{m['forms.wine_name']()} *" id="{formId}-name" error={errors.name}>
            <Input
                id="{formId}-name"
                name="name"
                value={initial?.name ?? ''}
                placeholder={m['placeholders.wine_name_example']()}
            />
        </FormField>
        <FormField label={m['common.producer']()} error={errors.producerId ?? errors.producer}>
            <SearchableSelect
                name="producerId"
                bind:value={producerId}
                options={references.producers}
                placeholder={m['forms.search_producers_placeholder']()}
                allowCreate
                onCreate={createProducer}
                valueField="id"
            />
        </FormField>
    </div>

    <LocationPicker bind:appellationId error={errors.appellationId} />

    <div class="grid gap-4 sm:grid-cols-3">
        <FormField label="{m['common.type']()} *" error={errors.typeId}>
            <SearchableSelect
                name="typeId"
                bind:value={typeId}
                options={references.wineTypes}
                placeholder={m['forms.search_wine_types_placeholder']()}
                allowCreate
                onCreate={createType}
                valueField="id"
            />
        </FormField>
        <FormField label="{m['common.color']()} *" error={errors.colorId}>
            <SearchableSelect
                name="colorId"
                bind:value={colorId}
                options={references.wineColors}
                placeholder={m['forms.search_wine_colors_placeholder']()}
                allowCreate
                onCreate={createColor}
                valueField="id"
            />
        </FormField>
        <FormField label={m['common.classification']()} error={errors.classificationId}>
            <SearchableSelect
                name="classificationId"
                bind:value={classificationId}
                options={references.wineClassifications}
                placeholder={m['forms.search_classifications_placeholder']()}
                allowCreate
                onCreate={createClassification}
                valueField="id"
            />
        </FormField>
    </div>

    <div class="grid gap-4 sm:grid-cols-3">
        <FormField label={m['common.website']()} id="{formId}-website" error={errors.website}>
            <Input
                id="{formId}-website"
                name="website"
                type="url"
                value={initial?.website ?? ''}
                placeholder={m['placeholders.website_example']()}
            />
        </FormField>
        <FormField label={m['forms.rating_1_to_5']()} id="{formId}-rating" error={errors.rating}>
            <Input
                id="{formId}-rating"
                name="rating"
                type="text"
                inputmode="decimal"
                value={formatInputNumber(initial?.rating)}
                placeholder={m['placeholders.rating_example']()}
            />
        </FormField>
        <FormField
            label={m['forms.target_quantity']()}
            id="{formId}-target"
            error={errors.targetQuantity}
            hint={m['forms.desired_bottles_to_have']()}
        >
            <Input
                id="{formId}-target"
                name="targetQuantity"
                type="text"
                inputmode="decimal"
                value={formatInputNumber(initial?.targetQuantity)}
                placeholder={m['placeholders.target_quantity_example']()}
            />
        </FormField>
    </div>

    <FormField
        label={m['common.description']()}
        id="{formId}-description"
        error={errors.description}
    >
        <LongTextarea
            id="{formId}-description"
            name="description"
            value={initial?.description ?? ''}
            placeholder={m['forms.tasting_notes_awards']()}
            rows={3}
        />
    </FormField>

    <ImagePicker
        bind:imageId={image.id}
        bind:file={image.file}
        bind:previewUrl={image.previewUrl}
    />
</form>

<DialogFooter class="gap-2">
    <Button type="button" variant="outline" onclick={onCancel}>{m['common.cancel']()}</Button>
    {#if !wine}
        <Button
            type="submit"
            form={formId}
            name="next"
            value="addBottle"
            variant={firstBottle ? 'default' : 'outline'}
            disabled={save.pending !== null}
        >
            {save.pending === 'addBottle' ? m['forms.saving']() : m['forms.save_and_add_bottle']()}
        </Button>
    {/if}
    {#if !firstBottle}
        <Button type="submit" form={formId} disabled={save.pending !== null}>
            {save.pending === '' ? m['forms.saving']() : action}
        </Button>
    {/if}
</DialogFooter>
