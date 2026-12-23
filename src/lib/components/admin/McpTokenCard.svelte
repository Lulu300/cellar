<script lang="ts">
    import { tick } from 'svelte';
    import { invalidate } from '$app/navigation';
    import { ADMIN_SETTINGS } from '#lib/shared/dependencies.js';
    import { page } from '$app/state';
    import { Bot, Copy, Plus, SquarePen, Trash } from '@lucide/svelte';
    import { m } from '#lib/paraglide/messages.js';
    import { Badge } from '#lib/components/ui/badge/index.js';
    import { Button } from '#lib/components/ui/button/index.js';
    import { Card, CardContent, CardHeader, CardTitle } from '#lib/components/ui/card/index.js';
    import McpTokenDialog from '#lib/components/admin/dialogs/McpTokenDialog.svelte';
    import { refocus } from '#lib/components/layout/button-states.js';
    import { confirm } from '#lib/components/layout/confirm.svelte.js';
    import { toasts } from '#lib/stores/toast.svelte.js';
    import { ApiError, errorMessage, request } from '#lib/api/client.js';
    import type { McpTokenDTO, NewMcpTokenDTO } from '#lib/shared/dto.js';
    import { MAX_MCP_TOKENS } from '#lib/shared/schemas/mcp-token.js';
    import { formatDateTime } from '#lib/utils/format.js';

    /** The tokens as the server has them: what a token may do never shows before it is saved. */
    let { tokens }: { tokens: McpTokenDTO[] } = $props();

    // The address this page was opened at, which an assistant on the same network reaches too.
    const mcpUrl = $derived(new URL('/mcp', page.url.origin).href);
    const full = $derived(tokens.length >= MAX_MCP_TOKENS);
    const cardId = $props.id();
    const fullId = `${cardId}-full`;
    const onceId = `${cardId}-once`;
    const revokeId = (id: string) => `${cardId}-revoke-${id}`;

    // Shown once, then forgotten: the server keeps only its hash.
    let created = $state.raw<NewMcpTokenDTO | null>(null);
    let tokenElement = $state<HTMLElement>();
    let copyButton = $state<HTMLElement | null>(null);
    let createButton = $state<HTMLElement | null>(null);

    let dialogOpen = $state(false);
    let edited = $state.raw<McpTokenDTO | null>(null);
    // As last read, or as it was once it is gone from the list.
    const editing = $derived(tokens.find(({ id }) => id === edited?.id) ?? edited);
    let revoking = $state(false);
    // A change got no clear answer, and the list could not be read since.
    let unsure = $state(false);
    let list = $state<HTMLElement>();

    /** Where the focus goes when what had it is gone. */
    const landing = () => (full ? list?.querySelector('button') : createButton);
    let opener: HTMLElement | null = null;
    $effect(() => {
        if (dialogOpen) return;
        // The dialog gives the focus back to the button that opened it, unless that button went
        // with its token, or was greyed meanwhile.
        void tick().then(() => {
            if (opener && (!opener.isConnected || opener.matches(':disabled'))) landing()?.focus();
            opener = null;
        });
    });
    // Its secret goes with the token, once the list that held it no longer does.
    let listed = false;
    $effect(() => {
        const nowListed = tokens.some(({ id }) => id === created?.id);
        if (listed && !nowListed) created = null;
        listed = nowListed;
    });

    let doubts = 0;
    async function reload() {
        const before = doubts;
        await invalidate(ADMIN_SETTINGS);
        // A list asked before the last doubt does not clear it.
        if (doubts === before) unsure = false;
    }

    /**
     * Reads the list again, or gives why it cannot be. The API is asked first: without a network,
     * invalidate() would replace the page.
     */
    async function tryReload(): Promise<unknown> {
        try {
            await request('/api/admin/mcp-tokens');
        } catch (failure) {
            unsure = true;
            return failure;
        }
        await reload();
        return undefined;
    }

    /**
     * Reads the list again after a failure that leaves a doubt: without a clear answer, the server
     * may have saved the change, and a missing token or a name taken shows that the list was not up
     * to date.
     */
    async function readAfter(failure: unknown) {
        const status = failure instanceof ApiError ? failure.status : 0;
        if (status >= 400 && status < 500 && status !== 404 && status !== 409) return;
        doubts++;
        await tryReload();
    }

    async function readAgain() {
        const failure = await tryReload();
        if (failure) toasts.add(errorMessage(failure));
        await refocus(landing);
    }

    /** The dialog may be closed already: the button that has the focus may go with the list. */
    async function readAfterDialog(failure?: unknown) {
        await (failure ? readAfter(failure) : reload());
        if (!dialogOpen) await refocus(landing);
    }

    function openDialog(token: McpTokenDTO | null, button: HTMLElement) {
        opener = button;
        edited = token;
        dialogOpen = true;
    }

    async function showCreated(token: NewMcpTokenDTO, wasOpen: boolean) {
        listed = false;
        created = token;
        await tick();
        // Copying it is what comes next, unless the user has gone on to something else.
        if (wasOpen) copyButton?.focus();
    }

    // The clipboard needs a secure context: over plain HTTP on the LAN it is missing, and the token
    // is selected instead, for the user to copy it by hand.
    async function copyToken({ token }: NewMcpTokenDTO) {
        try {
            await navigator.clipboard.writeText(token);
            toasts.add(m['admin.token_copied'](), 'success');
        } catch {
            if (tokenElement) getSelection()?.selectAllChildren(tokenElement);
            toasts.add(m['admin.token_selected'](), 'warning');
        }
    }

    async function revoke({ id, name }: McpTokenDTO) {
        if (
            !(await confirm({
                message: m['admin.mcp_revoke_confirm']({ name }),
                confirmLabel: m['admin.mcp_revoke']()
            }))
        ) {
            return;
        }
        revoking = true;
        try {
            await request(`/api/admin/mcp-tokens/${id}`, { method: 'DELETE' });
            if (created?.id === id) created = null;
            toasts.add(m['toast.mcp_token_revoked'](), 'success');
            await reload();
        } catch (failure) {
            toasts.add(errorMessage(failure));
            await readAfter(failure);
        } finally {
            revoking = false;
        }
        // The button went with its token, or lost the focus while it was disabled.
        await refocus(() => document.getElementById(revokeId(id)) ?? landing());
    }
</script>

<!-- The whole width of the page: the list may be long. -->
<Card class="md:col-span-full">
    <CardHeader>
        <CardTitle class="flex items-center gap-2">
            <Bot class="h-5 w-5" />
            {m['admin.mcp_access']()}
        </CardTitle>
    </CardHeader>
    <CardContent class="space-y-4">
        <p class="text-sm text-muted-foreground">{m['admin.mcp_description']()}</p>
        <div class="space-y-1">
            <p class="text-sm">{m['common.label']({ label: m['admin.mcp_address']() })}</p>
            <code class="block select-all break-all rounded bg-muted p-2 text-xs">{mcpUrl}</code>
        </div>
        <div class="space-y-1">
            <Button
                bind:ref={createButton}
                variant="outline"
                disabled={full}
                aria-describedby={full ? fullId : undefined}
                onclick={(event) => openDialog(null, event.currentTarget)}
            >
                <Plus class="h-4 w-4" />
                {m['admin.mcp_create_token']()}
            </Button>
            {#if full}
                <p id={fullId} class="text-xs text-muted-foreground">
                    {m['errors.too_many_mcp_tokens']({ max: MAX_MCP_TOKENS })}
                </p>
            {/if}
        </div>
        {#if created}
            {@const shown = created}
            {@const name = tokens.find(({ id }) => id === shown.id)?.name ?? shown.name}
            <div class="space-y-2 rounded-lg border border-primary/30 bg-primary/5 p-3">
                <p class="text-sm font-medium [overflow-wrap:anywhere]">{name}</p>
                <p id={onceId} class="text-sm">{m['admin.mcp_token_shown_once']()}</p>
                <div class="flex items-start gap-2">
                    <code
                        bind:this={tokenElement}
                        class="block flex-1 select-all break-all rounded bg-muted p-2 text-xs"
                    >
                        {shown.token}
                    </code>
                    <Button
                        bind:ref={copyButton}
                        variant="outline"
                        size="sm"
                        aria-describedby={onceId}
                        onclick={() => copyToken(shown)}
                    >
                        <Copy class="h-4 w-4" />
                        {m['admin.copy_token']()}
                    </Button>
                </div>
            </div>
        {/if}
        <div>
            <div class={unsure ? 'mb-4 flex flex-wrap items-center gap-2' : undefined}>
                <p role="status" class="text-sm text-warning">
                    {unsure ? m['admin.mcp_tokens_unsure']() : ''}
                </p>
                {#if unsure}
                    <Button variant="outline" size="sm" onclick={readAgain}>
                        {m['admin.mcp_tokens_read_again']()}
                    </Button>
                {/if}
            </div>
            <ul
                bind:this={list}
                class="grid gap-2 md:grid-cols-2 xl:grid-cols-3"
                aria-label={m['admin.mcp_tokens']()}
            >
                {#each tokens as token (token.id)}
                    <li class="space-y-1 rounded-lg border p-3">
                        <div class="flex items-start justify-between gap-2">
                            <div class="min-w-0 flex-1 space-y-1">
                                <p class="text-sm font-medium [overflow-wrap:anywhere]">
                                    {token.name}
                                </p>
                                <div class="flex flex-wrap items-center gap-2">
                                    <Badge variant={token.write ? 'default' : 'secondary'}>
                                        {token.write
                                            ? m['admin.mcp_read_and_write']()
                                            : m['admin.mcp_read_only']()}
                                    </Badge>
                                    {#if token.sample}
                                        <code class="text-xs text-muted-foreground">
                                            {m['admin.mcp_token_sample']({ sample: token.sample })}
                                        </code>
                                    {/if}
                                </div>
                            </div>
                            <div class="flex shrink-0 gap-1">
                                <Button
                                    size="sm"
                                    variant="ghost"
                                    aria-label={m['admin.mcp_edit_token_named']({
                                        name: token.name
                                    })}
                                    onclick={(event) => openDialog(token, event.currentTarget)}
                                >
                                    <SquarePen class="h-4 w-4" />
                                </Button>
                                <Button
                                    id={revokeId(token.id)}
                                    size="sm"
                                    variant="ghost"
                                    disabled={revoking}
                                    aria-label={m['admin.mcp_revoke_named']({ name: token.name })}
                                    onclick={() => revoke(token)}
                                >
                                    <Trash class="h-4 w-4" />
                                </Button>
                            </div>
                        </div>
                        <p class="text-xs text-muted-foreground">
                            {m['admin.mcp_token_created']({
                                date: formatDateTime(token.createdAt)
                            })}
                        </p>
                        <p class="text-xs text-muted-foreground">
                            {token.lastUsedAt
                                ? m['admin.mcp_token_last_used']({
                                      date: formatDateTime(token.lastUsedAt)
                                  })
                                : m['admin.mcp_token_never_used']()}
                        </p>
                    </li>
                {:else}
                    <li class="text-sm">{m['admin.mcp_token_missing']()}</li>
                {/each}
            </ul>
        </div>
    </CardContent>
</Card>

<McpTokenDialog
    bind:open={dialogOpen}
    {editing}
    {unsure}
    onCreated={showCreated}
    onSettled={readAfterDialog}
/>
