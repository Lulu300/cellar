<script lang="ts">
    import { m } from '#lib/paraglide/messages.js';
    import { getLocale } from '#lib/paraglide/runtime.js';
    import { Input } from '#lib/components/ui/input/index.js';
    import { Calendar } from '@lucide/svelte';
    import { dateAfterInput, formatLocaleDate } from './locale-date';
    import { quietButton } from '#lib/components/layout/button-states.js';

    let {
        value = $bindable(''),
        id = '',
        name,
        disabled = false,
        invalid = false
    }: {
        value?: string;
        id?: string;
        name?: string;
        disabled?: boolean;
        /** Marks the field as refused by a form check. */
        invalid?: boolean;
    } = $props();

    let dateInput = $state<HTMLInputElement>();

    // A native form hears of each date typed in the text field, as from the date input it sends.
    $effect(() => {
        void value;
        if (name) dateInput?.dispatchEvent(new Event('input', { bubbles: true }));
    });

    // What the user types, with the value it gave. It stays as typed until showValue, even when it
    // is a date already: « 1/25/2024 » may be on its way to 11/25/2024, and writing it in full
    // would move the caret. Another value, as from the calendar, replaces it. A text that is no
    // date gives the date `before` the typing, not one that it went through.
    let typed = $state.raw<{ text: string; value: string; before: string } | null>(null);
    const displayValue = $derived(
        typed?.value === value ? typed.text : formatLocaleDate(value, getLocale())
    );

    function type(text: string) {
        const before = typed?.value === value ? typed.before : value;
        value = dateAfterInput(text, getLocale(), before);
        // A field once emptied holds no date to go back to.
        typed = { text, value, before: text && before };
    }

    // On leaving the field, or sending the form with Enter. A half-typed date is not the value: the
    // field shows the date that is sent.
    function showValue() {
        typed = null;
    }

    function openCalendar() {
        if (!disabled) {
            dateInput?.showPicker?.();
        }
    }
</script>

<div class="relative">
    <Input
        {id}
        type="text"
        bind:value={() => displayValue, type}
        {disabled}
        aria-invalid={invalid || undefined}
        placeholder={m['placeholders.date']()}
        onblur={showValue}
        onkeydown={({ key }) => {
            if (key === 'Enter') showValue();
        }}
        class="pr-10"
    />

    <!-- Calendar icon button -->
    <button
        type="button"
        class="absolute right-2 top-1/2 -translate-y-1/2 rounded-md p-1 {quietButton}"
        {disabled}
        onclick={openCalendar}
        aria-label={m['forms.open_calendar']()}
    >
        <Calendar class="h-4 w-4 text-muted-foreground" aria-hidden="true" />
    </button>

    <!-- Hidden date input for calendar picker -->
    <input
        type="date"
        bind:this={dateInput}
        bind:value
        {name}
        {disabled}
        class="absolute opacity-0 pointer-events-none -z-10"
        tabindex="-1"
        aria-hidden="true"
    />
</div>
