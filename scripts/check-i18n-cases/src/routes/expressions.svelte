<button
    onclick={() => {
        // It doesn't ask
        save();
    }}
>
    Save it
</button>
<button onclick={() => rename(name.replace(/'/g, '’'))}>Rename it</button>
<button
    onclick={() => {
        /* It isn't slow,
           nor is it fast */
        empty();
    }}
>
    Empty it
</button>
{#if matches({ colour: 'Deep red' })}
    <p>{`${firstYear} – ${lastYear}`}</p>
    <p title="{year} {'Pick a case'}">{m['cases.used']()}</p>
{/if}
