import { mount, tick, unmount, type Component } from 'svelte';
import { page } from 'vitest/browser';
import ConfirmDialog from '#lib/components/layout/ConfirmDialog.svelte';
import { confirmation } from '#lib/components/layout/confirm.svelte.js';
import ToastContainer from '#lib/components/layout/ToastContainer.svelte';
import { m } from '#lib/paraglide/messages.js';
import { toasts } from '#lib/stores/toast.svelte.js';

let mounted: Record<string, unknown>[] = [];

/** `initial` as the props that a parent gives: each one is new to the component once it is set. */
function parentProps<Props extends object>(initial: Props): Props {
    const props = {} as Props;
    for (const name of Object.keys(initial) as (keyof Props)[]) {
        let value = $state.raw(initial[name]);
        Object.defineProperty(props, name, {
            enumerable: true,
            get: () => value,
            set: (next) => (value = next)
        });
    }
    // Setting a prop that was not given would do nothing: it throws instead.
    return Object.preventExtensions(props);
}

/**
 * Shows a component in the page, with the toasts and the confirmation dialog that the root layout
 * puts around every page. Returns its props: the test can set them, as a parent does, and read what
 * the component writes to a bound one. Only those in `initial`: give it each one that the test uses.
 */
export async function show<Props extends Record<string, unknown>>(
    component: Component<Props>,
    initial: Props
): Promise<Props> {
    const props = parentProps(initial);
    const target = document.body;
    if (mounted.length === 0) {
        mounted.push(mount(ToastContainer, { target }), mount(ConfirmDialog, { target }));
    }
    mounted.push(mount(component, { target, props }));
    await tick();
    return props;
}

/** Removes what the test showed: setup.ts calls it after each one. */
export async function removeShown() {
    const components = mounted;
    mounted = [];
    toasts.items = [];
    confirmation.answer(false);
    await Promise.all(components.map((component) => unmount(component)));
}

/** The toast that says `text`, rather than an alert within the component. */
export const toast = (text: string | RegExp) =>
    page
        .getByRole('alert')
        .filter({ hasText: text })
        .filter({ has: page.getByRole('button', { name: m['common.close_notification']() }) });
