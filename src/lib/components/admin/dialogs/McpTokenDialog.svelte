<script lang="ts">
    import { onDestroy } from 'svelte';
    import { Bot } from '@lucide/svelte';
    import { trackOpenings } from '#lib/components/layout/dialog-openings.svelte.js';
    import { Input } from '#lib/components/ui/input/index.js';
    import { Label } from '#lib/components/ui/label/index.js';
    import { m } from '#lib/paraglide/messages.js';
    import { toasts } from '#lib/stores/toast.svelte.js';
    import { errorMessage, request } from '#lib/api/client.js';
    import type { McpTokenDTO, NewMcpTokenDTO } from '#lib/shared/dto.js';
    import { MCP_TOKEN_NAME_MAX_LENGTH } from '#lib/shared/schemas/mcp-token.js';
    import SettingsDialog from './SettingsDialog.svelte';

    /** Creates an MCP token, or changes the name and the rights of `editing`. */
    let {
        open = $bindable(false),
        editing,
        unsure,
        onCreated,
        onSettled
    }: {
        open: boolean;
        editing: McpTokenDTO | null;
        /** `editing` may not be what the server has: every field is sent. */
        unsure: boolean;
        /** Shows the new token, this once; `wasOpen` tells whether the dialog was still open. */
        onCreated: (created: NewMcpTokenDTO, wasOpen: boolean) => void;
        /** Reads the list again after a save, or after a failure that leaves a doubt about it. */
        onSettled: (failure?: unknown) => Promise<void>;
    } = $props();

    const thisOpening = trackOpenings(() => open);

    // What the owner entered since the opening. The rest follows the list and is not sent, so that a
    // new name does not give back a right removed meanwhile on another page. What was entered is
    // sent at each attempt: the server may have saved the last one, and lost the answer.
    let typedName = $state<string>();
    let chosenWrite = $state<boolean>();
    const name = $derived(typedName ?? editing?.name ?? '');
    const write = $derived(chosenWrite ?? editing?.write ?? false);
    let error = $state('');
    let saving = $state(false);
    let left = false;
    onDestroy(() => (left = true));

    const rightsId = $props.id();
    const title = $derived(editing ? m['admin.mcp_edit_token']() : m['admin.mcp_create_token']());
    const nameMissing = $derived(name.trim() === '');

    $effect(() => {
        if (!open) return;
        typedName = undefined;
        chosenWrite = undefined;
        error = '';
    });

    async function create(stillOpen: () => boolean) {
        const created = await request<NewMcpTokenDTO>('/api/admin/mcp-tokens', {
            method: 'POST',
            json: { name: name.trim(), write }
        });
        if (left) {
            // It cannot be shown any more: said until the user closes it.
            toasts.add(m['admin.mcp_token_not_shown']({ name: created.name }), 'warning', 0);
            return;
        }
        toasts.add(m['toast.mcp_token_created'](), 'success');
        const wasOpen = stillOpen();
        if (wasOpen) open = false;
        onCreated(created, wasOpen);
    }

    async function change({ id }: McpTokenDTO, stillOpen: () => boolean) {
        await request(`/api/admin/mcp-tokens/${id}`, {
            method: 'PATCH',
            json: {
                ...((unsure || typedName !== undefined) && { name: name.trim() }),
                ...((unsure || chosenWrite !== undefined) && { write })
            }
        });
        toasts.add(m['toast.mcp_token_updated'](), 'success');
        if (stillOpen()) open = false;
    }

    async function save() {
        if (nameMissing || saving) return;
        const stillOpen = thisOpening();
        // The dialog may show another token once the answer comes.
        const action = title;
        error = '';
        saving = true;
        try {
            await (editing ? change(editing, stillOpen) : create(stillOpen));
            await onSettled();
        } catch (failure) {
            if (stillOpen()) error = errorMessage(failure);
            else toasts.addAbout(action, errorMessage(failure));
            await onSettled(failure);
        } finally {
            saving = false;
        }
    }
</script>

<SettingsDialog
    bind:open
    {title}
    icon={Bot}
    description={editing
        ? m['admin.mcp_token_edit_description']()
        : m['admin.mcp_token_form_description']()}
    {error}
    {saving}
    missing={nameMissing ? m['admin.entity_name_missing']() : undefined}
    saveLabel={editing ? undefined : m['admin.mcp_create_token']()}
    onSave={save}
>
    <!-- A form, for Enter in the name -->
    <form
        class="space-y-4"
        onsubmit={(event) => {
            event.preventDefault();
            void save();
        }}
    >
        <div class="space-y-2">
            <Label for="mcp-token-name">{m['admin.mcp_token_name']()}</Label>
            <Input
                id="mcp-token-name"
                bind:value={() => name, (typed) => (typedName = typed)}
                maxlength={MCP_TOKEN_NAME_MAX_LENGTH}
                placeholder={m['placeholders.mcp_token_example']()}
                autocomplete="off"
                class="w-full"
            />
        </div>
        <div class="space-y-2">
            <div class="flex items-center space-x-2">
                <input
                    id="mcp-token-write"
                    type="checkbox"
                    bind:checked={() => write, (chosen) => (chosenWrite = chosen)}
                    aria-describedby={rightsId}
                    class="rounded border-input"
                />
                <Label for="mcp-token-write">{m['admin.mcp_allow_write']()}</Label>
            </div>
            <p id={rightsId} class="text-xs text-muted-foreground">
                {write ? m['admin.mcp_allows_write']() : m['admin.mcp_allows_read']()}
            </p>
        </div>
    </form>
</SettingsDialog>
