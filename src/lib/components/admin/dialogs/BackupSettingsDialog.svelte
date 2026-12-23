<script lang="ts">
    import { invalidate } from '$app/navigation';
    import { ADMIN_BACKUPS } from '#lib/shared/dependencies.js';
    import { Button } from '#lib/components/ui/button/index.js';
    import { Input } from '#lib/components/ui/input/index.js';
    import { Label } from '#lib/components/ui/label/index.js';
    import OptionSelect from '#lib/components/forms/OptionSelect.svelte';
    import { Clock } from '@lucide/svelte';
    import { trackOpenings } from '#lib/components/layout/dialog-openings.svelte.js';
    import { m } from '#lib/paraglide/messages.js';
    import { toasts } from '#lib/stores/toast.svelte.js';
    import { errorMessage, request } from '#lib/api/client.js';
    import type { BackupSettingsDTO, NewTokenDTO } from '#lib/shared/dto.js';
    import { followSaved } from './saved-form.svelte.js';
    import SettingsDialog from './SettingsDialog.svelte';

    let {
        open = $bindable(false),
        settings
    }: {
        open: boolean;
        /** The saved settings, which the form starts from. */
        settings: BackupSettingsDTO;
    } = $props();

    const thisOpening = trackOpenings(() => open);

    let form = $state({
        autoBackupEnabled: false,
        autoBackupInterval: 24,
        autoBackupKeepCount: 7,
        autoBackupMode: 'internal',
        autoExportIncludeImages: false
    });
    let error = $state('');
    let saving = $state(false);
    // Shown once, then forgotten: the server keeps only its hash.
    let cronToken = $state('');
    let isGeneratingToken = $state(false);
    // A token made since the dialog opened counts before the page's data is reloaded.
    let hasBackupToken = $derived(settings.hasBackupToken || cronToken !== '');

    // The Content-Type is not optional: SvelteKit refuses a POST without one from another origin.
    let cronCommand = $derived(
        `curl -fsS -X POST -H 'Authorization: Bearer ${cronToken}' -H 'Content-Type: application/json' ${window.location.origin}/api/admin/auto-backup`
    );

    followSaved(
        () => open,
        () => ({
            autoBackupEnabled: settings.autoBackupEnabled,
            autoBackupInterval: settings.autoBackupInterval,
            autoBackupKeepCount: settings.autoBackupKeepCount,
            autoBackupMode: settings.autoBackupMode,
            autoExportIncludeImages: settings.autoExportIncludeImages
        }),
        () => form,
        (saved) => (form = saved)
    );

    $effect(() => {
        if (!open) return;
        error = '';
        cronToken = '';
    });

    async function generateCronToken() {
        const stillOpen = thisOpening();
        error = '';
        isGeneratingToken = true;
        try {
            const { token } = await request<NewTokenDTO>('/api/admin/backup-token', {
                method: 'POST'
            });
            if (stillOpen()) cronToken = token;
            // It has already replaced the one of the cron job: said until the user closes it.
            else toasts.add(m['admin.cron_token_not_shown'](), 'warning', 0);
        } catch {
            if (stillOpen()) error = m['admin.token_failed']();
            else toasts.addAbout(m['admin.auto_backup_settings'](), m['admin.token_failed']());
            return;
        } finally {
            isGeneratingToken = false;
        }
        // Saved or not, the dialog opened again must know of it.
        await invalidate(ADMIN_BACKUPS);
    }

    // The server checks the ranges and says what is wrong.
    async function save() {
        const stillOpen = thisOpening();
        error = '';
        saving = true;
        try {
            await request('/api/admin/backup-settings', { method: 'PUT', json: form });
            toasts.add(m['toast.backup_settings_saved'](), 'success');
            if (stillOpen()) open = false;
            await invalidate(ADMIN_BACKUPS);
        } catch (failure) {
            if (stillOpen()) error = errorMessage(failure);
            else toasts.addAbout(m['admin.auto_backup_settings'](), errorMessage(failure));
        } finally {
            saving = false;
        }
    }
</script>

<SettingsDialog
    bind:open
    title={m['admin.auto_backup_settings']()}
    icon={Clock}
    description={m['admin.backup_settings_description']()}
    {error}
    {saving}
    onSave={save}
>
    <div class="flex items-center space-x-2">
        <input
            id="auto-backup-enabled"
            type="checkbox"
            bind:checked={form.autoBackupEnabled}
            class="rounded border-input"
        />
        <Label for="auto-backup-enabled">
            {m['admin.enable_auto_backup']()}
        </Label>
    </div>

    <div class="space-y-2">
        <Label for="backup-interval">
            {m['admin.backup_interval_hours']()}
        </Label>
        <Input
            id="backup-interval"
            type="number"
            bind:value={form.autoBackupInterval}
            min="1"
            max="168"
            placeholder={m['placeholders.session_timeout_example']()}
            class="w-full"
            disabled={!form.autoBackupEnabled}
        />
        <p class="text-xs text-muted-foreground">
            {m['admin.backup_interval_help']()}
        </p>
    </div>

    <div class="space-y-2">
        <Label for="backup-keep-count">{m['admin.keep_backup_count']()}</Label>
        <Input
            id="backup-keep-count"
            type="number"
            bind:value={form.autoBackupKeepCount}
            min="1"
            max="50"
            placeholder="7"
            class="w-full"
            disabled={!form.autoBackupEnabled}
        />
        <p class="text-xs text-muted-foreground">
            {m['admin.keep_backup_count_help']()}
        </p>
    </div>

    <div class="space-y-2">
        <div class="flex items-center space-x-2">
            <input
                id="auto-export-include-images"
                type="checkbox"
                bind:checked={form.autoExportIncludeImages}
                disabled={!form.autoBackupEnabled}
                class="rounded border-input"
            />
            <Label for="auto-export-include-images">
                {m['admin.auto_export_include_images']()}
            </Label>
        </div>
        <p class="text-xs text-muted-foreground">
            {m['admin.auto_export_include_images_help']()}
        </p>
    </div>

    <div class="space-y-2">
        <Label for="backup-mode">{m['admin.backup_mode']()}</Label>
        <OptionSelect
            id="backup-mode"
            bind:value={form.autoBackupMode}
            options={[
                { value: 'internal', label: m['admin.internal_scheduler']() },
                { value: 'cron', label: m['admin.external_cron_job']() }
            ]}
            disabled={!form.autoBackupEnabled}
        />
    </div>

    {#if form.autoBackupEnabled && form.autoBackupMode === 'cron'}
        <div class="space-y-2 rounded-md border p-3">
            <p class="text-xs text-muted-foreground">
                {m['admin.cron_mode_help']()}
            </p>
            {#if cronToken}
                <p class="text-xs font-medium">
                    {m['admin.cron_token_shown_once']()}
                </p>
                <code class="block select-all break-all rounded bg-muted p-2 text-xs">
                    {cronCommand}
                </code>
            {:else}
                <p class="text-xs">
                    {hasBackupToken
                        ? m['admin.cron_token_exists']()
                        : m['admin.cron_token_missing']()}
                </p>
            {/if}
            <Button
                size="sm"
                variant="outline"
                onclick={generateCronToken}
                disabled={isGeneratingToken}
            >
                {hasBackupToken ? m['admin.regenerate_token']() : m['admin.generate_token']()}
            </Button>
        </div>
    {/if}
</SettingsDialog>
