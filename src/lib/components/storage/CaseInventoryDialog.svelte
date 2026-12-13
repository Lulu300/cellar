<script lang="ts">
    import { onMount, tick, untrack } from 'svelte';
    import { Camera, X } from '@lucide/svelte';
    import { request } from '#lib/api/client.js';
    import QrScannerDialog from '#lib/components/barcode/QrScannerDialog.svelte';
    import { availabilityLabel } from '#lib/components/bottles/availability.js';
    import { whenLoggedIn } from '#lib/components/bottles/bottle-dialogs.svelte.js';
    import { bottleName } from '#lib/components/bottles/bottle-table.js';
    import MoveBottlesDialog from '#lib/components/bottles/MoveBottlesDialog.svelte';
    import ScrollingDialogContent from '#lib/components/layout/ScrollingDialogContent.svelte';
    import { Button } from '#lib/components/ui/button/index.js';
    import { Dialog } from '#lib/components/ui/dialog/index.js';
    import { Input } from '#lib/components/ui/input/index.js';
    import { Label } from '#lib/components/ui/label/index.js';
    import { m } from '#lib/paraglide/messages.js';
    import { BottleAvailability } from '#lib/shared/bottle-availability.js';
    import type { BottleWithDefinitionDTO, Jsonified } from '#lib/shared/dto.js';
    import { CaseInventory } from './case-inventory.svelte.js';

    type Bottle = Jsonified<BottleWithDefinitionDTO>;

    let {
        storageCase,
        caseNames,
        onClose,
        onChanged
    }: {
        storageCase: { id: string; name: string };
        caseNames: ReadonlyMap<string, string>;
        onClose: () => void;
        onChanged: () => Promise<void>;
    } = $props();

    const id = $props.id();
    const name = $derived(caseNames.get(storageCase.id) ?? storageCase.name);
    const inventory = new CaseInventory<Bottle>(untrack(() => storageCase.id));
    const results = $derived(inventory.results);
    const progress = $derived(
        m['storage.inventory_progress']({
            found: results.found.length,
            total: inventory.expected.length
        })
    );

    let loading = $state(true);
    let error = $state('');
    let changed = $state(false);
    let code = $state('');
    let input = $state<HTMLInputElement | null>(null);
    let scanning = $state(false);
    let moving = $state.raw<Bottle | null>(null);
    let last = $state('');

    // Include old labels too: a consumed bottle is a known discrepancy, not an unknown code.
    async function load() {
        loading = true;
        error = '';
        changed = false;
        try {
            inventory.refresh(await request<Bottle[]>('/api/bottles'));
        } catch {
            error = m['storage.failed_to_load_bottles']();
        } finally {
            loading = false;
        }
    }
    onMount(load);

    function scan(value: string) {
        inventory.scan(value);
        last = value.trim();
    }

    const feedback = $derived.by(() => {
        if (!last) return '';
        const repeat = results.duplicates.find(({ code }) => code === last);
        if (repeat) return [last, m['storage.inventory_duplicates'](), repeat.count].join(' · ');
        if (results.unknown.includes(last))
            return [last, m['storage.inventory_unknown']()].join(' · ');
        const other = results.unexpected.find((b) => b.barcode === last);
        const bottle = other ?? results.found.find((b) => b.barcode === last);
        return bottle
            ? [
                  last,
                  bottleName(bottle),
                  other ? m['storage.inventory_unexpected']() : m['storage.inventory_found']()
              ].join(' · ')
            : '';
    });

    async function reviewMove(bottle: Bottle) {
        // A second person may already have corrected the location during the count.
        await load();
        if (error) return;
        const current = results.unexpected.find(({ id }) => id === bottle.id);
        if (
            !current ||
            current.storageCaseId !== bottle.storageCaseId ||
            current.availability !== bottle.availability ||
            current.barcode !== bottle.barcode
        ) {
            changed = true;
            await onChanged();
            return;
        }
        moving = current;
    }

    async function reload() {
        moving = null;
        await Promise.all([load(), onChanged()]);
    }

    // A checked row changes lists. Keep keyboard focus in the list being counted.
    async function toggle(bottles: Bottle[], index: number) {
        const bottle = bottles[index];
        const next = bottles[index + 1] ?? bottles[index - 1] ?? bottle;
        inventory.toggle(bottle);
        last = '';
        await tick();
        document.getElementById(id + next.id)?.focus();
    }

    function location(bottle: Bottle) {
        if (bottle.availability !== BottleAvailability.AVAILABLE)
            return availabilityLabel(bottle.availability);
        const place = bottle.storageCase;
        return place ? (caseNames.get(place.id) ?? place.name) : m['storage.no_storage_case']();
    }
</script>

{#snippet details(bottle: Bottle)}
    <span class="block font-medium">{bottleName(bottle)}</span>
    <span class="block text-xs text-muted-foreground">
        {[
            bottle.definition.producer,
            bottle.definition.color,
            bottle.format,
            bottle.barcode ||
                [m['storage.without_barcode'](), '#' + bottle.id.slice(0, 8)].join(' · ')
        ]
            .filter(Boolean)
            .join(' · ')}
    </span>
{/snippet}

{#snippet remove(label: string, action: () => void)}
    <Button
        size="icon"
        variant="ghost"
        title={label}
        aria-label={label}
        onclick={() => {
            action();
            last = '';
            input?.focus();
        }}
    >
        <X aria-hidden="true" />
    </Button>
{/snippet}

{#snippet toolbar()}
    {#if !loading && !error}
        <div role="status" class="rounded-md bg-muted px-3 py-2 text-sm font-medium wrap-anywhere">
            {progress}
            {#if feedback}
                <p class="line-clamp-2 text-xs font-normal text-muted-foreground">{feedback}</p>
            {/if}
        </div>
    {/if}
{/snippet}

<Dialog bind:open={() => true, (open) => !open && onClose()}>
    <ScrollingDialogContent
        title={m['storage.inventory_title']({ name })}
        class="sm:max-w-xl wrap-anywhere"
        {toolbar}
    >
        <div class="space-y-4 text-sm">
            <p class="text-muted-foreground">{m['storage.inventory_hint']()}</p>
            {#if loading}
                <p role="status">{m['storage.loading_bottles']()}</p>
            {:else if error}
                <p role="alert" class="text-destructive">{error}</p>
                <Button variant="outline" onclick={load}>{m['common.retry']()}</Button>
            {:else}
                {#if changed}
                    <p role="alert" class="text-destructive">{m['storage.inventory_changed']()}</p>
                {/if}
                <form
                    class="flex flex-wrap gap-2 items-center"
                    onsubmit={(e) => {
                        e.preventDefault();
                        scan(code);
                        code = '';
                        input?.focus();
                    }}
                >
                    <Label class="basis-full" for={id}>{m['common.barcode']()}</Label>
                    <Input
                        {id}
                        bind:ref={input}
                        bind:value={code}
                        autocomplete="off"
                        autocapitalize="off"
                        spellcheck="false"
                        class="basis-full sm:flex-1"
                    />
                    <Button type="submit" disabled={!code.trim()}>{m['common.add']()}</Button>
                    <Button variant="outline" onclick={() => (scanning = true)}>
                        <Camera aria-hidden="true" />
                        {m['wines.scan']()}
                    </Button>
                </form>

                {#if results.unexpected.length}
                    <section class="rounded-md border p-3">
                        <h3 class="font-semibold">
                            {m['storage.inventory_unexpected']()} ({results.unexpected.length})
                        </h3>
                        {#each results.unexpected as bottle (bottle.id)}
                            <div class="py-2 space-y-1">
                                <div class="flex gap-2 items-center">
                                    <div class="flex-1 min-w-0">
                                        {@render details(bottle)}
                                        <span class="font-medium text-primary-text"
                                            >{location(bottle)}</span
                                        >
                                    </div>
                                    {@render remove(
                                        m['storage.inventory_remove']({
                                            code: bottle.barcode ?? bottleName(bottle)
                                        }),
                                        () => inventory.toggle(bottle)
                                    )}
                                </div>
                                {#if bottle.availability === BottleAvailability.AVAILABLE}
                                    <Button
                                        size="sm"
                                        variant="outline"
                                        class="h-auto min-h-9 max-w-full whitespace-normal"
                                        onclick={() => whenLoggedIn(() => reviewMove(bottle))}
                                    >
                                        {m['storage.inventory_move']({ name })}
                                    </Button>
                                {/if}
                            </div>
                        {/each}
                    </section>
                {/if}

                {#if results.unknown.length}
                    <section>
                        <h3 class="font-semibold">
                            {m['storage.inventory_unknown']()} ({results.unknown.length})
                        </h3>
                        {#each results.unknown as item (item)}
                            <div class="flex items-center justify-between gap-2">
                                <code>{item}</code>
                                {@render remove(m['storage.inventory_remove']({ code: item }), () =>
                                    inventory.remove(item)
                                )}
                            </div>
                        {/each}
                    </section>
                {/if}
                {#if results.repeats}
                    <section>
                        <h3 class="font-semibold">
                            {m['storage.inventory_duplicates']()} ({results.repeats})
                        </h3>
                        {#each results.duplicates as repeat (repeat.code)}
                            <div class="flex items-center justify-between gap-2">
                                <code>{repeat.code} (+{repeat.count})</code>
                                {@render remove(
                                    m['storage.inventory_keep_one']({ code: repeat.code }),
                                    () => inventory.dismissDuplicates(repeat.code)
                                )}
                            </div>
                        {/each}
                    </section>
                {/if}

                {#each [results.missing, results.found] as bottles, index (index)}
                    <section>
                        <h3 class="font-semibold">
                            {index === 0
                                ? m['storage.inventory_missing']()
                                : m['storage.inventory_found']()} ({bottles.length})
                        </h3>
                        <div class="divide-y">
                            {#each bottles as bottle, position (bottle.id)}
                                <label class="flex gap-3 items-center py-2 cursor-pointer">
                                    <input
                                        id={id + bottle.id}
                                        type="checkbox"
                                        class="size-5 shrink-0 accent-primary"
                                        checked={inventory.checked(bottle)}
                                        onchange={() => toggle(bottles, position)}
                                    />
                                    <span>{@render details(bottle)}</span>
                                </label>
                            {/each}
                        </div>
                    </section>
                {/each}
            {/if}
        </div>
    </ScrollingDialogContent>
</Dialog>

<QrScannerDialog
    bind:open={scanning}
    continuous
    onScan={scan}
    feedback={[progress, feedback].filter(Boolean).join(' · ')}
/>

{#if moving}
    <MoveBottlesDialog
        bottles={[moving]}
        initialCaseId={storageCase.id}
        onClose={() => (moving = null)}
        onSaved={reload}
        onMissing={reload}
    >
        <div class="wrap-anywhere text-sm">{@render details(moving)}</div>
    </MoveBottlesDialog>
{/if}
