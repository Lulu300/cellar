/**
 * For the answer to a request that comes once its dialog was closed, and maybe opened again for
 * something else. Call it once in the component. Before each request, call what it returns, which
 * gives a function that tells whether the dialog is still open since then:
 *
 *     const thisOpening = trackOpenings(() => open);
 *
 *     const stillOpen = thisOpening();
 *     await request(…);
 *     if (stillOpen()) open = false;
 *
 * Tell the result in a toast when it is not: the dialog no longer can.
 */
export function trackOpenings(isOpen: () => boolean): () => () => boolean {
    let closings = 0;
    $effect(() => {
        if (!isOpen()) return;
        return () => void closings++;
    });
    return () => {
        const before = closings;
        return () => closings === before;
    };
}
