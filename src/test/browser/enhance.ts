import type { ActionResult, SubmitFunction } from '$app/forms';

/** What `enhance` makes of the answer to a form: the result of the action, or an error. */
async function send(form: HTMLFormElement, formData: FormData): Promise<ActionResult> {
    // As SvelteKit: a file only leaves in a multipart form
    const body =
        form.enctype === 'multipart/form-data'
            ? formData
            : new URLSearchParams(formData as unknown as Record<string, string>);
    try {
        const response = await fetch(form.action, { method: 'POST', body });
        const result = await response.json().catch(() => null);
        if (['success', 'failure', 'redirect', 'error'].includes(result?.type)) return result;
        // Refused by the hooks, before any action
        return { type: 'error', error: { status: response.status, message: response.statusText } };
    } catch {
        return { type: 'error', error: { status: 500, message: 'Internal Error' } };
    }
}

const update = async () => {
    throw new Error("The component tests do not have SvelteKit's own handling of a form's result");
};

/** `use:enhance` for a form whose submit function handles the result, as every form here does. */
export function enhance(form: HTMLFormElement, submit: SubmitFunction) {
    async function onsubmit(event: SubmitEvent) {
        event.preventDefault();
        const formData = new FormData(form, event.submitter);
        const sending = {
            action: new URL(form.action),
            formData,
            formElement: form,
            controller: new AbortController(),
            submitter: event.submitter
        };
        let cancelled = false;
        const callback = await submit({ ...sending, cancel: () => (cancelled = true) });
        if (cancelled) return;
        const result = await send(form, formData);
        await (callback ?? update)({ ...sending, result, update });
    }
    form.addEventListener('submit', onsubmit);
    return { destroy: () => form.removeEventListener('submit', onsubmit) };
}
