import { untrack } from 'svelte';
import type { Attachment } from 'svelte/attachments';
import { m } from '#lib/paraglide/messages.js';

/** A save shorter than the delay dims nothing: a flash would be all that shows of it. */
const DIMMED = ['opacity-60', 'transition-opacity', 'delay-300', 'duration-200'];

/**
 * Locks the fields of a form while its save runs, since the answer closes or empties them: what
 * would be typed meanwhile would be lost. To attach to the element that holds the fields, without
 * the button that cancels:
 *
 *     <div {@attach lockWhile(() => saving)}>
 *
 * `inert` alone would drop the focus on the page: it waits on a line that only a screen reader
 * finds, which says `text`, and goes back where it was once the save has ended, unless the user
 * moved it. Fields that appear during a save are not locked: it is that of a dialog closed since.
 */
export function lockWhile(
    saving: () => boolean,
    text: () => string = m['forms.saving']
): Attachment<HTMLElement> {
    return (fields) => {
        let focused: Element | null = null;
        const line = document.createElement('p');
        line.role = 'status';
        line.tabIndex = -1;
        line.className = 'sr-only';
        fields.before(line);

        function giveFocusBack() {
            if (document.activeElement !== line) return;
            if (focused instanceof HTMLElement) focused.focus({ preventScroll: true });
            // What had it may be greyed or gone.
            line.blur();
        }
        // A dialog opened during the save, such as the login, gives the focus back to the line once
        // closed, which may be after the save. So the line stays, empty.
        line.addEventListener('focus', () => {
            if (!fields.inert) giveFocusBack();
        });

        let ofClosedDialog = untrack(saving);
        $effect(() => {
            if (!saving()) ofClosedDialog = false;
            if (!saving() || ofClosedDialog) return;
            focused = document.activeElement;
            fields.inert = true;
            fields.classList.add(...DIMMED);
            line.textContent = untrack(text);
            line.focus({ preventScroll: true });
            return () => {
                fields.inert = false;
                fields.classList.remove(...DIMMED);
                line.textContent = '';
                giveFocusBack();
            };
        });
        return () => line.remove();
    };
}
