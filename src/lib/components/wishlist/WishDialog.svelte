<script lang="ts">
    import { onDestroy, untrack } from 'svelte';
    import { m } from '#lib/paraglide/messages.js';
    import { Button } from '#lib/components/ui/button/index.js';
    import {
        Dialog,
        DialogContent,
        DialogFooter,
        DialogHeader,
        DialogTitle
    } from '#lib/components/ui/dialog/index.js';
    import { Input } from '#lib/components/ui/input/index.js';
    import FormField from '#lib/components/forms/FormField.svelte';
    import { ImageUploads } from '#lib/components/forms/image-uploads.js';
    import { lockWhile } from '#lib/components/forms/lock-fields.svelte.js';
    import PhotoField from '#lib/components/forms/PhotoField.svelte';
    import { trackOpenings } from '#lib/components/layout/dialog-openings.svelte.js';
    import { NAME_MAX_LENGTH } from '#lib/shared/text-limits.js';
    import { toasts } from '#lib/stores/toast.svelte.js';
    import WishDetailFields from './WishDetailFields.svelte';
    import { replaceWish, saveWithPhoto, type Wish } from './wishes.js';

    /**
     * Changes a wish, in the order of the form that adds one: the photo and the name of a text
     * wish, then its note and quantity. A text wish that gets its wine meanwhile is from then on
     * edited, and saved, as a wish for that wine.
     */
    let { wish, onClose }: { wish: Wish; onClose: () => void } = $props();

    const formId = $props.id();
    const initial = untrack(() => wish);
    let text = $state(initial.text ?? '');
    let quantity = $state<number | null>(initial.quantity);
    let note = $state(initial.note ?? '');
    let imageId = $state(initial.imageId ?? '');
    let file = $state<File | null>(null);
    let previewUrl = $state(initial.imageUrl ?? '');
    let saving = $state(false);

    // Open while it is mounted
    const thisOpening = trackOpenings(() => true);
    const uploads = new ImageUploads();
    onDestroy(() => uploads.close());

    async function save(event: SubmitEvent) {
        event.preventDefault();
        saving = true;
        const stillOpen = thisOpening();
        const tellLate = (outcome: string, type?: 'success') =>
            toasts.addAbout(m['wishlist.edit'](), outcome, type);
        const fields = { quantity: quantity ?? null, note };
        const saved = await saveWithPhoto(
            uploads,
            wish.wine ? { file: null, imageId: '' } : { file, imageId },
            (photoId) =>
                replaceWish(
                    initial.id,
                    wish.wine
                        ? { ...fields, definitionId: wish.wine.id }
                        : { ...fields, text, imageId: photoId }
                ),
            (error) => (stillOpen() ? toasts.add(error) : tellLate(error))
        );
        saving = false;
        if (!saved) return;
        if (stillOpen()) onClose();
        else tellLate(m['toast.saved'](), 'success');
    }
</script>

<Dialog open onOpenChange={(open) => !open && onClose()}>
    <DialogContent class="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
            <DialogTitle>{m['wishlist.edit']()}</DialogTitle>
        </DialogHeader>
        <form id={formId} class="space-y-4 px-1" onsubmit={save} {@attach lockWhile(() => saving)}>
            {#if wish.wine}
                <p class="font-medium">{wish.wine.name}</p>
            {:else}
                <PhotoField label={m['wishlist.photo']()} bind:imageId bind:file bind:previewUrl />
                <FormField label="{m['forms.wine_name']()} *" id="{formId}-text">
                    <Input
                        id="{formId}-text"
                        bind:value={text}
                        maxlength={NAME_MAX_LENGTH}
                        required
                    />
                </FormField>
            {/if}
            <WishDetailFields bind:note bind:quantity />
        </form>
        <DialogFooter class="gap-2">
            <Button type="button" variant="outline" onclick={onClose}>
                {m['common.cancel']()}
            </Button>
            <Button type="submit" form={formId} disabled={saving}>
                {saving ? m['forms.saving']() : m['common.save']()}
            </Button>
        </DialogFooter>
    </DialogContent>
</Dialog>
