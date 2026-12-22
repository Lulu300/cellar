<script lang="ts">
    import type { Snippet } from 'svelte';
    import { Dialog, DialogContent } from '#lib/components/ui/dialog/index.js';

    /**
     * The frame of a dialog that changes bottles, open while it is mounted. It is not closed while
     * a change is on its way: the guard against sending it twice goes with the dialog.
     */
    let {
        sending,
        onClose,
        children
    }: {
        sending: boolean;
        onClose: () => void;
        children: Snippet;
    } = $props();
</script>

<Dialog bind:open={() => true, (open) => !open && !sending && onClose()}>
    <DialogContent
        class="max-h-[90dvh] grid-cols-1 overflow-y-auto sm:max-w-md"
        showCloseButton={!sending}
    >
        {@render children()}
    </DialogContent>
</Dialog>
