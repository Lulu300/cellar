<script lang="ts">
    import { Dialog } from '#lib/components/ui/dialog/index.js';
    import ScrollingDialogContent from '#lib/components/layout/ScrollingDialogContent.svelte';
    import { Button } from '#lib/components/ui/button/index.js';
    import { MapPinOff } from '@lucide/svelte';
    import { m } from '#lib/paraglide/messages.js';

    let { open = $bindable(false), onConfirm }: { open: boolean; onConfirm: () => void } = $props();

    function confirm() {
        open = false;
        onConfirm();
    }
</script>

<Dialog bind:open>
    <ScrollingDialogContent title={m['admin.clean_images']()} icon={MapPinOff} class="max-w-lg">
        <div class="space-y-3 text-sm">
            <p>{m['admin.clean_images_what']()}</p>
            <p>{m['admin.clean_images_backups']()}</p>
            <p class="text-xs text-destructive">{m['admin.action_cannot_be_undone']()}</p>
        </div>
        {#snippet footer()}
            <Button variant="outline" onclick={() => (open = false)}>
                {m['common.cancel']()}
            </Button>
            <Button onclick={confirm}>{m['admin.clean_images_confirm']()}</Button>
        {/snippet}
    </ScrollingDialogContent>
</Dialog>
