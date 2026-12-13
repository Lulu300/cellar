import { MediaQuery } from 'svelte/reactivity';

/** Reactive media query matching viewports at or above `breakpoint` (defaults to true on SSR). */
export function minWidth(breakpoint: string): { readonly current: boolean } {
    return new MediaQuery(`(min-width: ${breakpoint})`, true);
}
