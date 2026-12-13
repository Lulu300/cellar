import { isSameName } from '#lib/shared/names.js';

type Option = { id: string; name: string };

/** Without an active entry, Enter must never choose between equally good matches. */
export function typedChoice(filtered: Option[], search: string) {
    if (filtered.length === 1) return filtered[0];
    const exact = filtered.filter((option) => isSameName(option.name, search));
    return exact.length === 1 ? exact[0] : undefined;
}

/** Fixed coordinates are relative to the layout viewport, which the keyboard can partly hide. */
export function dropdownPosition(
    rect: Pick<DOMRect, 'top' | 'bottom'>,
    viewport: Pick<VisualViewport, 'offsetTop' | 'height'>
) {
    const gap = 4;
    const maximum = 240;
    const before = rect.top - gap - viewport.offsetTop;
    const after = viewport.offsetTop + viewport.height - rect.bottom - gap;
    const above = after < maximum && before > after;
    return {
        above,
        top: above ? rect.top - gap : rect.bottom + gap,
        maxHeight: Math.max(0, Math.min(maximum, above ? before : after))
    };
}
