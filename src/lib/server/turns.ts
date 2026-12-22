import { setImmediate } from 'node:timers/promises';

/** How long, in ms, a long job keeps the event loop before the requests that wait are served. */
const TURN_MS = 5;

/**
 * Runs the steps of a long job, letting the requests that wait be served between two steps. The job
 * must hold no transaction on the app's connection: those requests would write in it.
 */
export async function runInTurns<T>(steps: Generator<void, T>): Promise<T> {
    let turnEnd = performance.now() + TURN_MS;
    for (;;) {
        const step = steps.next();
        if (step.done) return step.value;
        if (performance.now() >= turnEnd) {
            await setImmediate();
            turnEnd = performance.now() + TURN_MS;
        }
    }
}

/** Runs the steps of a job without a pause. */
export function runAtOnce<T>(steps: Generator<void, T>): T {
    for (;;) {
        const step = steps.next();
        if (step.done) return step.value;
    }
}
