<script lang="ts">
    import { invalidate } from '$app/navigation';
    import { ADMIN_DATA, CELLAR } from '#lib/shared/dependencies.js';
    import { m } from '#lib/paraglide/messages.js';
    import {
        Dialog,
        DialogContent,
        DialogHeader,
        DialogTitle
    } from '#lib/components/ui/dialog/index.js';
    import { Button } from '#lib/components/ui/button/index.js';
    import { Input } from '#lib/components/ui/input/index.js';
    import { Label } from '#lib/components/ui/label/index.js';
    import OptionSelect from '#lib/components/forms/OptionSelect.svelte';
    import { lockWhile } from '#lib/components/forms/lock-fields.svelte.js';
    import { trackOpenings } from '#lib/components/layout/dialog-openings.svelte.js';
    import WineColorBadge from '#lib/components/wines/WineColorBadge.svelte';
    import { errorMessage, request } from '#lib/api/client.js';
    import { toasts } from '#lib/stores/toast.svelte.js';
    import type { ReferenceEntity } from '#lib/components/admin/entities.js';
    import type { ReferenceRow } from '#lib/shared/reference-tables.js';
    import { startingHex } from '#lib/shared/wine-colors.js';

    /** Adds an entry of a reference table, or edits `editing`. */
    let {
        open = $bindable(false),
        entity,
        editing,
        items,
        parents
    }: {
        open: boolean;
        entity: ReferenceEntity;
        editing: ReferenceRow | null;
        /** The entries listed, to tell an existing name from a new one. */
        items: ReferenceRow[];
        /** The rows the parent field offers (countries for a region), if the entity has one. */
        parents: ReferenceRow[];
    } = $props();

    const thisOpening = trackOpenings(() => open);

    const labels = $derived(entity.labels());
    let name = $state('');
    let parentId = $state('');
    // The colour picked, if any: until then, the row's own, or for a new row the one that its name
    // gets from the API (startingHex), so that the picker shows what a save gives.
    let pickedHex = $state<string | null>(null);
    const hex = $derived(pickedHex ?? editing?.hex ?? startingHex(name));
    let saving = $state(false);
    // Save is greyed until the form is complete: a line by the button says what is missing.
    const nameMissing = $derived(name.trim() === '');
    const parentMissing = $derived(!!entity.parent && parentId === '');
    const complete = $derived(!nameMissing && !parentMissing);
    const missingId = $props.id();

    // Fills the form each time it opens.
    $effect(() => {
        if (!open) return;
        name = editing?.name ?? '';
        parentId = (entity.parent && editing?.[entity.parent]) || '';
        pickedHex = null;
    });

    async function save(event: SubmitEvent) {
        event.preventDefault();
        if (!complete || saving) return;
        saving = true;
        const stillOpen = thisOpening();
        // The dialog may show another entry, or another table, once the answer comes.
        const [edited, listed, texts] = [editing, items, labels];
        const refuse = (reason: string) =>
            stillOpen()
                ? toasts.add(reason)
                : toasts.addAbout(edited ? texts.edit : texts.add, reason);
        try {
            const endpoint = `/api/${entity.slug}`;
            const saved = await request<ReferenceRow>(
                edited ? `${endpoint}/${edited.id}` : endpoint,
                {
                    method: edited ? 'PUT' : 'POST',
                    json: {
                        name: name.trim(),
                        ...(entity.parent && { [entity.parent]: parentId }),
                        ...(entity.hasColor && { hex })
                    }
                }
            );
            // A POST answers the entry that already has this name, and adds nothing.
            if (!edited && listed.some((item) => item.id === saved.id)) {
                refuse(texts.duplicate);
                return;
            }
            toasts.add(edited ? texts.updated : texts.added, 'success');
            if (stillOpen()) open = false;
            await Promise.all([invalidate(ADMIN_DATA), invalidate(CELLAR)]);
        } catch (error) {
            refuse(errorMessage(error));
        } finally {
            saving = false;
        }
    }
</script>

<Dialog bind:open>
    <DialogContent class="max-w-md">
        <DialogHeader>
            <DialogTitle>{editing ? labels.edit : labels.add}</DialogTitle>
        </DialogHeader>
        <form class="space-y-4 py-4" onsubmit={save}>
            <div class="space-y-4" {@attach lockWhile(() => saving)}>
                <div class="space-y-2">
                    <Label for="entity-name">{labels.name}</Label>
                    <Input
                        id="entity-name"
                        bind:value={name}
                        placeholder={labels.namePlaceholder}
                    />
                </div>
                {#if entity.hasColor}
                    <div class="space-y-2">
                        <Label for="entity-hex">{m['admin.color_value']()}</Label>
                        <!-- The badge shows the name as the lists will, in the colour picked -->
                        <div class="flex items-center gap-3">
                            <input
                                id="entity-hex"
                                type="color"
                                value={hex}
                                oninput={(event) => (pickedHex = event.currentTarget.value)}
                                class="h-9 w-14 cursor-pointer rounded-md border border-input bg-background p-1"
                            />
                            {#if name.trim()}
                                <WineColorBadge name={name.trim()} {hex} />
                            {/if}
                        </div>
                    </div>
                {/if}
                {#if labels.parent}
                    <div class="space-y-2">
                        <Label for="entity-parent">{labels.parent.label}</Label>
                        <OptionSelect
                            id="entity-parent"
                            bind:value={parentId}
                            placeholder={labels.parent.placeholder}
                            options={parents.map((parent) => ({
                                value: parent.id,
                                label: parent.countryName
                                    ? `${parent.name} (${parent.countryName})`
                                    : parent.name
                            }))}
                        />
                    </div>
                {/if}
            </div>
            {#if !complete}
                <div id={missingId} class="text-xs text-muted-foreground">
                    {#if nameMissing}
                        <p>{m['admin.entity_name_missing']()}</p>
                    {/if}
                    {#if parentMissing}
                        <p>{labels.parent?.missing}</p>
                    {/if}
                </div>
            {/if}
            <div class="flex justify-end gap-2">
                <Button type="button" variant="outline" onclick={() => (open = false)}>
                    {m['common.cancel']()}
                </Button>
                <Button
                    type="submit"
                    disabled={!complete || saving}
                    aria-describedby={complete ? undefined : missingId}
                >
                    {editing ? m['common.save']() : m['common.add']()}
                </Button>
            </div>
        </form>
    </DialogContent>
</Dialog>
