import { untrack } from 'svelte';

/**
 * Fills the form of a settings dialog with the saved settings each time it opens. Settings saved
 * since, such as by a save whose answer came late, show too, unless the user has typed something.
 * `form` reads the fields that `saved` gives, in the same order, and `fill` sets them.
 */
export function followSaved<Form>(
    isOpen: () => boolean,
    saved: () => Form,
    form: () => Form,
    fill: (saved: Form) => void
): void {
    // As text, to compare whole forms.
    let shown: string | null = null;
    $effect(() => {
        if (!isOpen()) {
            shown = null;
            return;
        }
        const next = JSON.stringify(saved());
        if (shown !== null && shown !== untrack(() => JSON.stringify(form()))) return;
        shown = next;
        fill(JSON.parse(next) as Form);
    });
}
