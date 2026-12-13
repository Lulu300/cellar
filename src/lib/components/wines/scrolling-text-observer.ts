type MeasureFn = () => () => void;

// One shared ResizeObserver for every ScrollingText on the page: reads are batched in a single
// animation frame before reactive writes run, avoiding interleaved layout thrashing.
const targets = new WeakMap<Element, MeasureFn>();
const pending = new Set<MeasureFn>();
let frame: number | null = null;
let observer: ResizeObserver | null = null;

function flush() {
    frame = null;
    const measurements = [...pending];
    pending.clear();
    const writes = measurements.map((measure) => measure());
    for (const write of writes) write();
}

function sharedObserver(): ResizeObserver {
    if (!observer) {
        observer = new ResizeObserver((entries) => {
            for (const entry of entries) {
                const measure = targets.get(entry.target);
                if (measure) pending.add(measure);
            }
            if (pending.size > 0 && frame === null) {
                frame = requestAnimationFrame(flush);
            }
        });
    }
    return observer;
}

/** Observes `outer` and `inner` with the shared observer and returns a cleanup callback. */
export function observeScrollingText(
    outer: Element,
    inner: Element,
    measure: MeasureFn
): () => void {
    const obs = sharedObserver();
    targets.set(outer, measure);
    targets.set(inner, measure);
    obs.observe(outer);
    obs.observe(inner);
    return () => {
        obs.unobserve(outer);
        obs.unobserve(inner);
        targets.delete(outer);
        targets.delete(inner);
        pending.delete(measure);
        if (pending.size === 0 && frame !== null) {
            cancelAnimationFrame(frame);
            frame = null;
        }
    };
}
