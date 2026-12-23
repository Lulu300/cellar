<script lang="ts">
    import { onMount } from 'svelte';
    import { goto } from '$app/navigation';
    import { page } from '$app/state';
    import { Lock } from '@lucide/svelte';
    import { lockWhile } from '#lib/components/forms/lock-fields.svelte.js';
    import { Button, buttonVariants } from '#lib/components/ui/button/index.js';
    import {
        Dialog,
        DialogClose,
        DialogContent,
        DialogDescription,
        DialogFooter,
        DialogHeader,
        DialogTitle
    } from '#lib/components/ui/dialog/index.js';
    import { Input } from '#lib/components/ui/input/index.js';
    import { Label } from '#lib/components/ui/label/index.js';
    import { m } from '#lib/paraglide/messages.js';
    import { auth, newCodeProblem, refusalMessage } from '#lib/stores/auth.svelte.js';
    import { toasts } from '#lib/stores/toast.svelte.js';
    import { trackOpenings } from './dialog-openings.svelte.js';
    import { registerLoginDialog } from './login-prompt.js';

    let {
        oncancel
    }: {
        /** Called when the user closes the dialog without logging in. */
        oncancel: () => void;
    } = $props();

    let open = $state(false);
    const thisOpening = trackOpenings(() => open);
    let loginCode = $state('');
    let confirmCode = $state('');
    let setupToken = $state('');
    let loginError = $state('');
    let isLoggingIn = $state(false);
    // On first launch the same dialog asks for the code to set instead of the current one.
    const isChoosingCode = $derived(!auth.accessCodeSet);
    // The button is greyed without a code: the field says why before any click.
    const codeMissing = $derived(!loginCode.trim());

    // Each opening mounts the content again, and with it its portal, which then comes after the
    // dialogs already open: a list's dialog that asks for the code, or a 401 inside a dialog, finds
    // it above rather than hidden under them (same z-index, the later portal wins).
    let opened = $state(0);
    let afterLogin: (() => void) | undefined;

    /** Opens the dialog, with a notice such as why the session ended. */
    export function show(notice = '', openEditor?: () => void) {
        afterLogin = openEditor;
        loginCode = '';
        confirmCode = '';
        setupToken = '';
        loginError = notice;
        if (!open) opened++;
        open = true;
    }

    onMount(() => registerLoginDialog((openEditor) => show('', openEditor)));

    // Escape, the close button and Cancel all close the dialog through here, not a login.
    function handleOpenChange(isOpen: boolean) {
        if (!isOpen && !auth.isAuthenticated) {
            afterLogin = undefined;
            oncancel();
        }
    }

    /** Logs in: returns why it could not, or nothing. */
    async function logIn(stillOpen: () => boolean): Promise<string> {
        const wrongCode = m['auth.invalid_access_code']();
        let problem: string = wrongCode;
        try {
            if (await auth.authenticate(loginCode.trim())) {
                completeLogin(m['auth.successfully_logged_in']());
                return '';
            }
        } catch (error) {
            problem = refusalMessage(error, wrongCode, m['auth.login_error_occurred']());
        }
        // A code that the server did not check stays, for another try.
        if (problem === wrongCode && stillOpen()) loginCode = '';
        return problem;
    }

    /** Sets the first code and logs in: returns why it could not, or nothing. */
    async function chooseCode(): Promise<string> {
        try {
            // Trimmed like the code typed at login, which must match it.
            await auth.setFirstAccessCode(loginCode.trim(), setupToken);
            completeLogin(m['auth.access_code_set']());
            return '';
        } catch (error) {
            // Someone else chose a code first: the store says so, which turns the dialog, even one
            // opened since, into the login form. A code meant as a new one has no place there.
            if (auth.accessCodeSet) {
                loginCode = '';
                confirmCode = '';
            }
            return refusalMessage(
                error,
                m['auth.invalid_setup_token'](),
                m['auth.login_error_occurred']()
            );
        }
    }

    /** Why the first code cannot be sent yet, or nothing. */
    const firstCodeProblem = () =>
        newCodeProblem(loginCode.trim(), confirmCode.trim()) ||
        (setupToken.trim() ? '' : m['auth.please_enter_setup_token']());

    function completeLogin(message: string) {
        toasts.add(message, 'success');
        // A dialog opened since too: there is nothing left to ask.
        open = false;
        // Reruns every load, which drops the data preloaded while logged out, such as the redirect
        // of /admin that hovering its link fetched: otherwise the next click is sent back to
        // /wines?login. The ?login that may have opened the dialog goes too.
        const url = new URL(page.url.href);
        url.searchParams.delete('login');
        const openEditor = afterLogin;
        afterLogin = undefined;
        void goto(url, { replace: true, reset: false, refreshAll: true }).then(() => {
            if (auth.isAuthenticated && page.url.pathname === url.pathname) openEditor?.();
        });
    }

    async function submit(event: SubmitEvent) {
        event.preventDefault();
        if (isLoggingIn) return;
        loginError = isChoosingCode ? firstCodeProblem() : '';
        if (loginError) return;
        const stillOpen = thisOpening();
        const action = isChoosingCode ? m['auth.access_code']() : m['common.login']();
        isLoggingIn = true;
        const problem = await (isChoosingCode ? chooseCode() : logIn(stillOpen));
        isLoggingIn = false;
        if (!problem) return;
        if (stillOpen()) loginError = problem;
        else toasts.addAbout(action, problem);
    }
</script>

<!-- A click outside does not close it: a lost click would also leave a page that needs a session. -->
<Dialog bind:open onOpenChange={handleOpenChange}>
    {#key opened}
        <DialogContent class="max-w-md" interactOutsideBehavior="ignore">
            <DialogHeader>
                <DialogTitle class="flex items-center gap-3">
                    <span
                        class="flex-shrink-0 w-8 h-8 bg-primary/10 rounded-full flex items-center justify-center"
                    >
                        <Lock class="h-5 w-5 text-primary" />
                    </span>
                    {isChoosingCode
                        ? m['auth.choose_access_code']()
                        : m['auth.access_code_required']()}
                </DialogTitle>
                <DialogDescription>
                    {isChoosingCode
                        ? m['auth.choose_access_code_description']()
                        : m['auth.enter_access_code']()}
                </DialogDescription>
            </DialogHeader>

            <form class="space-y-4" onsubmit={submit}>
                <div class="space-y-2" {@attach lockWhile(() => isLoggingIn, m['admin.loading'])}>
                    <Label for="login-code">
                        {isChoosingCode ? m['auth.new_access_code']() : m['auth.access_code']()}
                    </Label>
                    <Input
                        id="login-code"
                        type="password"
                        bind:value={loginCode}
                        placeholder={isChoosingCode
                            ? m['placeholders.enter_new_access_code']()
                            : m['auth.enter_access_code_placeholder']()}
                        aria-describedby={codeMissing ? 'login-code-missing' : undefined}
                    />
                    {#if codeMissing}
                        <p id="login-code-missing" class="text-xs text-muted-foreground">
                            {isChoosingCode
                                ? m['auth.new_access_code_missing']()
                                : m['auth.access_code_missing']()}
                        </p>
                    {/if}
                    {#if isChoosingCode}
                        <Label for="confirm-code">{m['auth.confirm_access_code']()}</Label>
                        <Input
                            id="confirm-code"
                            type="password"
                            bind:value={confirmCode}
                            placeholder={m['placeholders.confirm_new_access_code']()}
                        />
                        <Label for="setup-token">{m['auth.setup_token']()}</Label>
                        <Input
                            id="setup-token"
                            type="text"
                            placeholder={m['auth.setup_token_placeholder']()}
                            autocomplete="off"
                            autocapitalize="characters"
                            spellcheck="false"
                            aria-describedby="setup-token-hint"
                            bind:value={setupToken}
                        />
                        <p id="setup-token-hint" class="text-xs text-muted-foreground">
                            {m['auth.setup_token_hint']()}
                        </p>
                    {/if}
                    {#if loginError}
                        <p class="text-sm text-destructive" role="alert">{loginError}</p>
                    {/if}
                </div>

                <DialogFooter>
                    <DialogClose type="button" class={buttonVariants({ variant: 'outline' })}>
                        {m['common.cancel']()}
                    </DialogClose>
                    <Button type="submit" disabled={codeMissing || isLoggingIn}>
                        {#if isLoggingIn}
                            <span
                                class="animate-spin rounded-full h-4 w-4 border-b-2 border-current"
                                aria-hidden="true"
                            ></span>
                        {/if}
                        {isChoosingCode ? m['common.save']() : m['common.login']()}
                    </Button>
                </DialogFooter>
            </form>
        </DialogContent>
    {/key}
</Dialog>
