<script lang="ts">
    import { onDestroy, untrack } from 'svelte';
    import { m } from '#lib/paraglide/messages.js';
    import { ApiError } from '#lib/api/client.js';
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
    import type { WishChanges } from '#lib/shared/schemas/wish.js';
    import { changeWish, saveWithPhoto, type Wish } from './wishes.js';

    /**
     * Changes a wish, in the order of the form that adds one: the photo and the name of a text
     * wish, then its note and quantity. A text wish that gets its wine meanwhile is from then on
     * edited, and saved, as a wish for that wine. Only what the user changed is sent: the rest may
     * have been changed elsewhere since.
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

    // Sent whatever they hold: the server may have saved them, and lost its answer.
    let unsure: string[] = [];
    function changes(photoId: string | null): WishChanges {
        const opened: WishChanges = {
            quantity: initial.quantity,
            note: initial.note ?? '',
            text: initial.text ?? '',
            imageId: initial.imageId
        };
        const now: WishChanges = {
            quantity: quantity ?? null,
            note,
            ...(!wish.wine && { text, imageId: photoId })
        };
        for (const field of Object.keys(now) as (keyof WishChanges)[]) {
            if (now[field] === opened[field] && !unsure.includes(field)) delete now[field];
        }
        return now;
    }

    async function send(photoId: string | null) {
        const sent = changes(photoId);
        try {
            return await changeWish(initial.id, sent);
        } catch (error) {
            const refused = error instanceof ApiError && error.status >= 400 && error.status < 500;
            if (!refused) unsure = [...unsure, ...Object.keys(sent)];
            throw error;
        }
    }

    async function save(event: SubmitEvent) {
        event.preventDefault();
        saving = true;
        const stillOpen = thisOpening();
        const tellLate = (outcome: string, type?: 'success') =>
            toasts.addAbout(m['wishlist.edit'](), outcome, type);
        const saved = await saveWithPhoto(
            uploads,
            wish.wine ? { file: null, imageId: '' } : { file, imageId },
            send,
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
