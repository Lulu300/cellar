<script lang="ts" module>
    import type { ClassValue } from 'clsx';
    import { cn, type WithElementRef } from '#lib/utils.js';
    import type { HTMLAnchorAttributes, HTMLButtonAttributes } from 'svelte/elements';

    const BUTTON_BASE =
        "focus-visible:border-ring focus-visible:ring-ring aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 aria-invalid:border-destructive inline-flex shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-md text-sm font-medium outline-none transition-all focus-visible:ring-[3px] disabled:pointer-events-none disabled:opacity-50 aria-disabled:pointer-events-none aria-disabled:opacity-50 [&_svg:not([class*='size-'])]:size-4 [&_svg]:pointer-events-none [&_svg]:shrink-0";

    // The hover and focus classes differ from the CLI's on purpose (UI-33): a hover that shows in
    // every theme and a full focus ring. Keep them when `shadcn add --overwrite` rewrites this file.
    const BUTTON_VARIANT = {
        default: 'bg-primary text-primary-foreground shadow-xs hover:bg-primary-hover',
        destructive:
            'bg-destructive shadow-xs hover:bg-destructive-hover dark:bg-destructive/60 dark:hover:bg-destructive/70 text-white',
        outline:
            'bg-background shadow-xs hover:bg-accent hover:text-accent-foreground dark:bg-input/30 dark:border-input dark:hover:bg-input/50 border',
        secondary: 'bg-secondary text-secondary-foreground shadow-xs hover:bg-secondary-hover',
        ghost: 'hover:bg-accent hover:text-accent-foreground',
        link: 'text-primary-text underline-offset-4 hover:underline'
    } as const;

    const BUTTON_SIZE = {
        default: 'h-9 px-4 py-2 has-[>svg]:px-3',
        sm: 'h-8 gap-1.5 rounded-md px-3 has-[>svg]:px-2.5',
        lg: 'h-10 rounded-md px-6 has-[>svg]:px-4',
        icon: 'size-9'
    } as const;

    export type ButtonVariant = keyof typeof BUTTON_VARIANT;
    export type ButtonSize = keyof typeof BUTTON_SIZE;

    export function buttonVariants({
        variant = 'default',
        size = 'default',
        class: className
    }: {
        variant?: ButtonVariant;
        size?: ButtonSize;
        class?: ClassValue;
    } = {}): string {
        return cn(BUTTON_BASE, BUTTON_VARIANT[variant], BUTTON_SIZE[size], className);
    }

    export type ButtonProps = WithElementRef<HTMLButtonAttributes> &
        WithElementRef<HTMLAnchorAttributes> & {
            variant?: ButtonVariant;
            size?: ButtonSize;
        };
</script>

<script lang="ts">
    let {
        class: className,
        variant = 'default',
        size = 'default',
        ref = $bindable(null),
        href = undefined,
        type = 'button',
        disabled,
        children,
        ...restProps
    }: ButtonProps = $props();
</script>

{#if href}
    <a
        bind:this={ref}
        data-slot="button"
        class={buttonVariants({ variant, size, class: className })}
        href={disabled ? undefined : href}
        aria-disabled={disabled}
        role={disabled ? 'link' : undefined}
        tabindex={disabled ? -1 : undefined}
        {...restProps}
    >
        {@render children?.()}
    </a>
{:else}
    <button
        bind:this={ref}
        data-slot="button"
        class={buttonVariants({ variant, size, class: className })}
        {type}
        {disabled}
        {...restProps}
    >
        {@render children?.()}
    </button>
{/if}
