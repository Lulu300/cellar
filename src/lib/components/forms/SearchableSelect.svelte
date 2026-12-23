<script lang="ts">
    import { tick } from 'svelte';
    import { Input } from '#lib/components/ui/input/index.js';
    import { Button } from '#lib/components/ui/button/index.js';
    import { m } from '#lib/paraglide/messages.js';
    import { folded, isSameName } from '#lib/shared/names.js';
    import { dropdownPosition, typedChoice } from './search-options.js';

    type Option = { id: string; name: string };
    /** A line of the list: an option, or one of the actions around them. */
    type Entry = { label: string; choose: () => void; class: string };

    let {
        options = [],
        value = $bindable(''),
        placeholder,
        allowCreate = false,
        onCreate = null,
        isLoading = false,
        disabled = false,
        valueField = 'name',
        autoFocus = true,
        name,
        id
    }: {
        options?: Option[];
        value?: string;
        placeholder?: string;
        allowCreate?: boolean;
        onCreate?: ((name: string) => Promise<Option>) | null;
        isLoading?: boolean;
        disabled?: boolean;
        /** 'name' binds the name of the selected option, 'id' its id. */
        valueField?: 'name' | 'id';
        /** Whether focusing the input opens the list. */
        autoFocus?: boolean;
        /** The name under which a native form receives the value. */
        name?: string;
        /** The id of the search field, for a label to name it. */
        id?: string;
    } = $props();

    const uid = $props.id();
    const listId = `${uid}-list`;
    const optionId = (index: number) => `${uid}-option-${index}`;
    const newItemMissingId = `${uid}-new-item-missing`;
    // Without it, `aria-describedby` is null: undefined would remove what FormField puts there.
    const messageId = `${uid}-message`;

    let searchTerm = $state('');
    let showNewInput = $state(false);
    let newItemName = $state('');
    // Add is greyed without a name: a line says why, before any click. A disabled list greys the
    // whole field, which says it.
    const newItemMissing = $derived(!newItemName.trim() && !disabled);
    // The last creation asked for, until its item comes: whether it runs or was refused, and whether
    // it is still wanted, so that its item is chosen or its name kept. It no longer is once the user
    // did something else in this list, which keeps their last choice. Leaving the field is not
    // something else.
    let creation = $state<{
        name: string;
        create: typeof onCreate;
        running: boolean;
        wanted: boolean;
        /** The button that sent the form meanwhile, pressed again once the item is chosen. */
        sentBy: HTMLElement | null;
    } | null>(null);
    const isCreating = $derived(!!creation?.running && creation.wanted);
    // The name stays in the field, where it looks chosen: a line says that it is not.
    const notAdded = $derived(!!creation?.wanted && !creation.running);
    const message = $derived(
        notAdded ? m['forms.not_added']() : creation?.sentBy ? m['common.adding']() : ''
    );
    let isOpen = $state(false);
    let needsChoice = $state(false);
    /** The entry that the arrow keys moved to, which Enter chooses; -1 for none. */
    let activeIndex = $state(-1);

    let inputElement = $state<HTMLInputElement | null>(null);
    let position = $state({ above: false, top: 0, left: 0, width: 200, maxHeight: 0 });

    const searchPlaceholder = $derived(placeholder ?? m['placeholders.search_or_select']());

    // Neither the case nor the accents count: « chateau » finds « Château ».
    const query = $derived(folded(searchTerm.trim()));
    const filteredOptions = $derived(
        options.filter((option) => option?.name && folded(option.name).includes(query))
    );

    const showDropdown = $derived(
        isOpen && (filteredOptions.length > 0 || (!!searchTerm.trim() && allowCreate))
    );

    const entries = $derived.by(() => {
        const list: Entry[] = [];
        if (value) {
            list.push({
                label: m['common.clear_selection'](),
                choose: clearSelection,
                class: 'text-muted-foreground border-b border-border/20'
            });
        }
        for (const option of filteredOptions) {
            list.push({
                label: option.name,
                choose: () => selectOption(option),
                class: 'text-popover-foreground border-b border-border/20 last:border-b-0'
            });
        }
        if (allowCreate && onCreate) {
            if (filteredOptions.length === 0 && searchTerm.trim()) {
                list.push({
                    label: m['forms.add_search_as_new']({ name: searchTerm.trim() }),
                    choose: handleCreateFromSearch,
                    class: 'text-primary-text font-medium'
                });
            }
            list.push({
                label: m['forms.add_new_item'](),
                choose: openNewInput,
                class: 'text-popover-foreground border-t border-border'
            });
        }
        return list;
    });

    // A screen reader follows the active entry while the focus stays in the input, which keeps it
    // inside the focus trap of a dialog although the list is moved out of it.
    const activeId = $derived(
        showDropdown && activeIndex >= 0 && activeIndex < entries.length
            ? optionId(activeIndex)
            : undefined
    );

    const displayValue = $derived.by(() => {
        if (!value) return '';
        if (valueField === 'id') {
            // Nothing to show for an id until the options that name it have loaded.
            return options.find((option) => option?.id === value)?.name ?? '';
        }
        return value;
    });

    // A native form hears of each value chosen, as from a field of its own: it can then forget
    // the error that a check left on this one.
    let hiddenInput = $state<HTMLInputElement>();
    $effect(() => {
        void value;
        hiddenInput?.dispatchEvent(new Event('input', { bubbles: true }));
    });

    // The value whose name the input shows. A value set from outside, by a prefilled form or a
    // parent that derives it, replaces the text once its name is known; typing does not, as it
    // clears the value with this one.
    let shownValue = '';
    $effect.pre(() => {
        if (value === shownValue || (value && !displayValue)) return;
        searchTerm = displayValue;
        shownValue = value;
        giveUpCreation();
    });

    // The list scrolls, so the entry reached with the arrows must be brought into view.
    $effect(() => {
        if (activeId) document.getElementById(activeId)?.scrollIntoView({ block: 'nearest' });
    });

    function close() {
        isOpen = false;
        activeIndex = -1;
        needsChoice = false;
    }

    // Another `onCreate` creates for something else, such as the regions of another country: what is
    // being created is not for it. A refused name stays: it can be sent again for them.
    $effect.pre(() => {
        if (!isCreating || creation?.create === onCreate) return;
        giveUpCreation();
        searchTerm = displayValue;
    });

    /** The item being created is still added to the options, but no longer chosen. */
    function giveUpCreation() {
        if (!creation) return;
        creation.wanted = false;
        creation.sentBy = null;
    }

    // A form sent while the item is being created would leave without it: it waits for the item.
    // Refused, or given up for something else in this list, the form is not sent.
    $effect(() => {
        const form = hiddenInput?.form;
        if (!form || !isCreating) return;
        const hold = (event: SubmitEvent) => {
            event.preventDefault();
            event.stopImmediatePropagation();
            creation!.sentBy = event.submitter;
        };
        form.addEventListener('submit', hold, { capture: true });
        return () => form.removeEventListener('submit', hold, { capture: true });
    });

    function selectOption(option: Option) {
        giveUpCreation();
        value = shownValue = valueField === 'id' ? option.id : option.name;
        searchTerm = option.name;
        close();
    }

    function clearSelection() {
        value = shownValue = '';
        searchTerm = '';
        close();
    }

    function chooseEntry(index: number) {
        if (disabled) return;
        entries[index]?.choose();
    }

    /** A typed new item may already exist, even several times under the same name. */
    async function selectOrCreate(name: string) {
        const existing = options.filter((option) => isSameName(option.name, name));
        if (existing.length > 1) {
            await closeNewInput();
            value = shownValue = '';
            searchTerm = name;
            isOpen = needsChoice = true;
            return;
        }
        if (existing.length === 1) {
            selectOption(existing[0]);
            if (showNewInput) await closeNewInput();
            return;
        }
        if (!onCreate) return;
        // Asked for again while it is being created: the request has left.
        if (creation?.running && creation.create === onCreate && isSameName(creation.name, name)) {
            creation.wanted = true;
            return;
        }

        creation = { name, create: onCreate, running: true, wanted: true, sentBy: null };
        const mine = creation;
        try {
            // The parent adds the new item to the options.
            const newItem = await onCreate(name.trim());
            if (newItem && mine.wanted) {
                const { sentBy } = mine;
                selectOption(newItem);
                if (showNewInput) await closeNewInput();
                await tick();
                // Does nothing if the button is greyed or gone with its form.
                sentBy?.click();
            }
            if (creation === mine) creation = null;
        } catch {
            // createReference told the user why the server refused; the field keeps what was typed.
            mine.running = false;
            mine.sentBy = null;
            // The list would cover the message under the field.
            if (mine.wanted) close();
        }
    }

    function openNewInput() {
        giveUpCreation();
        showNewInput = true;
        newItemName = '';
        close();
    }

    /** Goes back from the name of a new item to the search field, where the keyboard was. */
    async function closeNewInput() {
        giveUpCreation();
        showNewInput = false;
        newItemName = '';
        await tick();
        inputElement?.focus();
        // Focusing the field opens the list when autoFocus is on; the user has just left it.
        close();
    }

    async function handleAddNew() {
        if (newItemName.trim()) await selectOrCreate(newItemName);
    }

    async function handleCreateFromSearch() {
        if (searchTerm.trim()) await selectOrCreate(searchTerm);
    }

    /** Moves the active entry by one step, round the list, and opens it if needed. */
    function moveActive(step: 1 | -1) {
        isOpen = true;
        const count = entries.length;
        if (!showDropdown || !count) return;
        if (activeIndex < 0) activeIndex = step > 0 ? 0 : count - 1;
        else activeIndex = (activeIndex + step + count) % count;
    }

    function handleKeydown(event: KeyboardEvent) {
        switch (event.key) {
            case 'ArrowDown':
            case 'ArrowUp':
                event.preventDefault();
                moveActive(event.key === 'ArrowDown' ? 1 : -1);
                break;
            case 'Home':
            case 'End':
                // Without an active entry, these keys move the caret in the text.
                if (!activeId) return;
                event.preventDefault();
                activeIndex = event.key === 'Home' ? 0 : entries.length - 1;
                break;
            case 'Enter':
                event.preventDefault();
                if (activeId) chooseEntry(activeIndex);
                else chooseTypedName();
                break;
            case 'Escape':
                // Escape closes the list only, not the dialog that holds the field.
                if (showDropdown) event.stopPropagation();
                giveUpCreation();
                close();
                searchTerm = displayValue;
                break;
        }
    }

    /** Enter without an active entry: the exact name typed, the only match, or a new item. */
    function chooseTypedName() {
        const match = typedChoice(filteredOptions, searchTerm);
        if (match) {
            selectOption(match);
        } else if (filteredOptions.length > 1) {
            isOpen = needsChoice = true;
        } else if (searchTerm.trim() && filteredOptions.length === 0 && allowCreate && onCreate) {
            void handleCreateFromSearch();
        }
    }

    // Leaving the field, with Tab or a click elsewhere, closes the list and puts back the name of
    // the chosen value, or nothing if none was chosen. The name being created, or that
    // the server refused, stays to be corrected or sent again. A click on the list does not blur the
    // field, as the list keeps the focus away from itself.
    function handleBlur() {
        close();
        if (!creation?.wanted) searchTerm = displayValue;
    }

    // Fixed to the input so that a dialog or a scrolling parent does not clip the list.
    function updateDropdownPosition() {
        if (!inputElement) return;
        const rect = inputElement.getBoundingClientRect();
        const viewport = window.visualViewport ?? { offsetTop: 0, height: window.innerHeight };
        position = { ...dropdownPosition(rect, viewport), left: rect.left, width: rect.width };
    }

    $effect(() => {
        if (!isOpen) return;
        updateDropdownPosition();
        document.addEventListener('scroll', updateDropdownPosition, true);
        window.addEventListener('resize', updateDropdownPosition);
        window.visualViewport?.addEventListener('resize', updateDropdownPosition);
        window.visualViewport?.addEventListener('scroll', updateDropdownPosition);
        return () => {
            document.removeEventListener('scroll', updateDropdownPosition, true);
            window.removeEventListener('resize', updateDropdownPosition);
            window.visualViewport?.removeEventListener('resize', updateDropdownPosition);
            window.visualViewport?.removeEventListener('scroll', updateDropdownPosition);
        };
    });

    /** Moves the list to the end of the body, above the dialogs. */
    function portal(node: HTMLElement) {
        document.body.appendChild(node);
        return {
            destroy() {
                node.remove();
            }
        };
    }
</script>

<div class="relative">
    {#if name}
        <input bind:this={hiddenInput} type="hidden" {name} {value} {disabled} />
    {/if}
    {#if isLoading}
        <div class="text-sm text-muted-foreground">{m['admin.loading']()}</div>
    {:else if showNewInput}
        <div class="space-y-2">
            <!-- The user asked for this field from the list: the keyboard goes straight to it. -->
            <Input
                bind:value={newItemName}
                placeholder={m['forms.new_item_name']()}
                autofocus
                {disabled}
                oninput={giveUpCreation}
                aria-describedby={newItemMissing ? newItemMissingId : message ? messageId : null}
                onkeydown={(e) => {
                    if (e.key === 'Enter') {
                        e.preventDefault();
                        void handleAddNew();
                    } else if (e.key === 'Escape') {
                        // Escape leaves the new item only, not the dialog that holds the field.
                        e.stopPropagation();
                        void closeNewInput();
                    }
                }}
            />
            {#if newItemMissing}
                <p id={newItemMissingId} class="text-xs text-muted-foreground">
                    {m['forms.new_item_name_missing']()}
                </p>
            {/if}
            <div class="flex gap-2">
                <Button
                    type="button"
                    size="sm"
                    onclick={handleAddNew}
                    disabled={isCreating || !newItemName.trim() || disabled}
                >
                    {isCreating ? m['common.adding']() : m['common.add']()}
                </Button>
                <Button type="button" variant="outline" size="sm" onclick={closeNewInput}>
                    {m['common.cancel']()}
                </Button>
            </div>
        </div>
    {:else}
        <Input
            {id}
            bind:ref={inputElement}
            bind:value={searchTerm}
            placeholder={searchPlaceholder}
            {disabled}
            role="combobox"
            autocomplete="off"
            aria-autocomplete="list"
            aria-expanded={showDropdown}
            aria-controls={showDropdown ? listId : undefined}
            aria-activedescendant={activeId}
            aria-describedby={message ? messageId : null}
            onkeydown={handleKeydown}
            onblur={handleBlur}
            onfocus={() => {
                // Only set searchTerm to displayValue if there's already a selected value
                if (!searchTerm && displayValue && value) {
                    searchTerm = displayValue;
                }
                // Not on a field in error (FormField marks it), which a refused form focuses, nor
                // on a name not added: the list would cover the message under it. A click, typing
                // or the arrows still open it.
                if (
                    autoFocus &&
                    !notAdded &&
                    inputElement?.getAttribute('aria-invalid') !== 'true'
                ) {
                    isOpen = true;
                }
            }}
            oninput={(event) => {
                giveUpCreation();
                isOpen = true;
                needsChoice = false;
                activeIndex = -1;
                if (value && event.currentTarget.value !== displayValue) {
                    value = shownValue = '';
                }
            }}
            onclick={() => {
                isOpen = true;
            }}
        />
    {/if}
    <!-- Always there, for a screen reader to announce what comes in it -->
    <div aria-live="polite">
        {#if message}
            <p
                id={messageId}
                class={['mt-2 text-sm', notAdded ? 'text-destructive' : 'text-muted-foreground']}
            >
                {message}
            </p>
        {/if}
    </div>
</div>

{#if showDropdown}
    <!-- The focus stays in the input, which handles the keys: a press on the list must not take
         the focus, or the input would blur and close the list before the click. -->
    <div
        use:portal
        role="presentation"
        class="fixed z-[9999] bg-popover text-popover-foreground border rounded-md shadow-md overflow-y-auto pointer-events-auto wrap-anywhere"
        style:top="{position.top}px"
        style:left="{position.left}px"
        style:width="{position.width}px"
        style:max-height="{position.maxHeight}px"
        style:transform={position.above ? 'translateY(-100%)' : undefined}
        onmousedown={(e) => e.preventDefault()}
    >
        <div role="status">
            {#if needsChoice}
                <p class="px-3 py-2 text-sm font-medium border-b">{m['forms.choose_match']()}</p>
            {/if}
        </div>
        <div id={listId} role="listbox" tabindex="-1" aria-label={searchPlaceholder}>
            {#each entries as entry, index (index)}
                <!-- The input handles the keys and keeps the focus (aria-activedescendant). -->
                <!-- svelte-ignore a11y_click_events_have_key_events, a11y_interactive_supports_focus -->
                <div
                    id={optionId(index)}
                    role="option"
                    aria-selected={index === activeIndex}
                    class={[
                        'w-full px-3 py-2 text-left text-sm cursor-pointer hover:bg-accent hover:text-accent-foreground',
                        entry.class,
                        index === activeIndex && 'bg-accent text-accent-foreground'
                    ]}
                    onclick={() => chooseEntry(index)}
                >
                    {entry.label}
                </div>
            {/each}
        </div>
    </div>
{/if}
