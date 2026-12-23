<script lang="ts">
    import type { Component, Snippet } from 'svelte';
    import { lockWhile } from '#lib/components/forms/lock-fields.svelte.js';
    import ScrollingDialogContent from '#lib/components/layout/ScrollingDialogContent.svelte';
    import { Button } from '#lib/components/ui/button/index.js';
    import { Dialog } from '#lib/components/ui/dialog/index.js';
    import { m } from '#lib/paraglide/messages.js';

    /** The frame of a dialog that edits settings: what they are for, the fields, then Save. */
    let {
        open = $bindable(false),
        title,
        icon: Icon,
        description,
        error,
        saving,
        missing,
        saveLabel = m['common.save'](),
        onSave,
        children
    }: {
        open: boolean;
        title: string;
        icon: Component<{ class?: string }>;
        description: string;
        /** Why the server refused the settings. */
        error: string;
        saving: boolean;
        /** What the form lacks: Save is greyed until then, and this line says why. */
        missing?: string;
        saveLabel?: string;
        onSave: () => void;
        children: Snippet;
    } = $props();

    const missingId = $props.id();
</script>

<Dialog bind:open>
    <ScrollingDialogContent {title} {error} class="max-w-md">
        <div class="py-3">
            <div class="flex items-start gap-3">
                <div
                    class="flex-shrink-0 w-8 h-8 bg-primary/10 rounded-full flex items-center justify-center"
                >
                    <Icon class="h-5 w-5 text-primary" />
                </div>
                <div class="flex-1">
                    <p class="text-sm text-muted-foreground mb-4">{description}</p>
                    <div class="space-y-4" {@attach lockWhile(() => saving)}>
                        {@render children()}
                    </div>
                    {#if missing}
                        <p id={missingId} class="mt-4 text-xs text-muted-foreground">{missing}</p>
                    {/if}
                </div>
            </div>
        </div>
        {#snippet footer()}
            <Button variant="outline" onclick={() => (open = false)}>
                {m['common.cancel']()}
            </Button>
            <Button
                onclick={onSave}
                disabled={saving || !!missing}
                aria-describedby={missing ? missingId : undefined}
            >
                {saveLabel}
            </Button>
        {/snippet}
    </ScrollingDialogContent>
</Dialog>
