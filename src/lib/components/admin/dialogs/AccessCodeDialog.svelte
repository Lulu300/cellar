<script lang="ts">
    import {
        Dialog,
        DialogContent,
        DialogHeader,
        DialogTitle
    } from '#lib/components/ui/dialog/index.js';
    import { Button } from '#lib/components/ui/button/index.js';
    import { Input } from '#lib/components/ui/input/index.js';
    import { Label } from '#lib/components/ui/label/index.js';
    import { Key } from '@lucide/svelte';
    import { lockWhile } from '#lib/components/forms/lock-fields.svelte.js';
    import { trackOpenings } from '#lib/components/layout/dialog-openings.svelte.js';
    import { m } from '#lib/paraglide/messages.js';
    import { auth, newCodeProblem, refusalMessage } from '#lib/stores/auth.svelte.js';
    import { toasts } from '#lib/stores/toast.svelte.js';

    let { open = $bindable(false) }: { open: boolean } = $props();

    const thisOpening = trackOpenings(() => open);

    let currentAccessCode = $state('');
    let newAccessCode = $state('');
    let confirmAccessCode = $state('');
    let accessCodeError = $state('');
    // Greyed while the change runs, so that a double click sends it once.
    let changing = $state(false);
    // The button is greyed until the three fields hold something: a line by it says why.
    const fieldsMissing = $derived(
        !currentAccessCode.trim() || !newAccessCode.trim() || !confirmAccessCode.trim()
    );

    function closeDialog() {
        open = false;
        newAccessCode = '';
        confirmAccessCode = '';
        currentAccessCode = '';
        accessCodeError = '';
    }

    async function changeAccessCode() {
        if (changing) return;
        // Trimmed like the code typed at login, which must match the new one.
        const newCode = newAccessCode.trim();
        accessCodeError = newCodeProblem(newCode, confirmAccessCode.trim());
        if (accessCodeError) return;

        const stillOpen = thisOpening();
        changing = true;
        try {
            await auth.changeAccessCode(currentAccessCode.trim(), newCode);
            toasts.add(m['toast.access_code_changed'](), 'success');
            if (stillOpen()) closeDialog();
        } catch (error) {
            const message = refusalMessage(
                error,
                m['auth.invalid_access_code'](),
                m['admin.error_saving']()
            );
            if (stillOpen()) accessCodeError = message;
            else toasts.addAbout(m['admin.change_access_code'](), message);
        } finally {
            changing = false;
        }
    }
</script>

<Dialog bind:open onOpenChange={(isOpen) => !isOpen && closeDialog()}>
    <DialogContent class="max-w-md">
        <DialogHeader>
            <DialogTitle>{m['admin.change_access_code']()}</DialogTitle>
        </DialogHeader>
        <div class="space-y-4 py-4">
            <div class="flex items-start gap-3">
                <div
                    class="flex-shrink-0 w-8 h-8 bg-primary/10 rounded-full flex items-center justify-center"
                >
                    <Key class="h-5 w-5 text-primary" />
                </div>
                <div class="flex-1">
                    <p class="text-sm text-muted-foreground mb-4">
                        {m['admin.access_code_change_description']()}
                    </p>
                    <div class="space-y-4" {@attach lockWhile(() => changing)}>
                        <div class="space-y-2">
                            <Label for="current-access-code">
                                {m['admin.current_access_code']()}
                            </Label>
                            <Input
                                id="current-access-code"
                                type="password"
                                bind:value={currentAccessCode}
                                placeholder={m['placeholders.enter_current_access_code']()}
                                class="w-full"
                            />
                        </div>
                        <div class="space-y-2">
                            <Label for="new-access-code">{m['auth.new_access_code']()}</Label>
                            <Input
                                id="new-access-code"
                                type="password"
                                bind:value={newAccessCode}
                                placeholder={m['placeholders.enter_new_access_code']()}
                                class="w-full"
                            />
                        </div>
                        <div class="space-y-2">
                            <Label for="confirm-access-code">
                                {m['auth.confirm_access_code']()}
                            </Label>
                            <Input
                                id="confirm-access-code"
                                type="password"
                                bind:value={confirmAccessCode}
                                placeholder={m['placeholders.confirm_new_access_code']()}
                                class="w-full"
                            />
                        </div>
                        {#if accessCodeError}
                            <p class="text-sm text-destructive" role="alert">{accessCodeError}</p>
                        {/if}
                        {#if fieldsMissing}
                            <p
                                id="access-code-fields-missing"
                                class="text-xs text-muted-foreground"
                            >
                                {m['admin.access_code_fields_missing']()}
                            </p>
                        {/if}
                    </div>
                </div>
            </div>
            <div class="flex justify-end gap-2">
                <Button variant="outline" onclick={closeDialog}>
                    {m['common.cancel']()}
                </Button>
                <Button
                    onclick={changeAccessCode}
                    disabled={fieldsMissing || changing}
                    aria-describedby={fieldsMissing ? 'access-code-fields-missing' : undefined}
                >
                    {changing ? m['common.updating']() : m['admin.change_access_code']()}
                </Button>
            </div>
        </div>
    </DialogContent>
</Dialog>
