import { describe, expect, it } from 'vitest';
import { runAtOnce, runInTurns } from './turns';

/** `count` steps of about 2 ms each, which push their number into `log`. */
function* steps(count: number, log: (number | string)[]): Generator<void, string> {
    for (let step = 0; step < count; step++) {
        const end = performance.now() + 2;
        while (performance.now() < end);
        log.push(step);
        yield;
    }
    return 'done';
}

describe('runInTurns', () => {
    it('serves what waits between two steps, and returns the result', async () => {
        const log: (number | string)[] = [];
        const job = runInTurns(steps(20, log));
        setImmediate(() => log.push('served'));

        expect(await job).toBe('done');
        expect(log.filter((entry) => entry !== 'served')).toEqual([...Array(20).keys()]);
        expect(log.indexOf('served')).toBeLessThan(log.length - 1);
    });

    it('rejects with the error of a step', async () => {
        // eslint-disable-next-line require-yield -- it fails at its first step
        function* failing(): Generator<void, void> {
            throw new Error('refused');
        }
        await expect(runInTurns(failing())).rejects.toThrow('refused');
    });
});

describe('runAtOnce', () => {
    it('runs every step before anything else', () => {
        const log: (number | string)[] = [];
        setImmediate(() => log.push('served'));

        expect(runAtOnce(steps(10, log))).toBe('done');
        expect(log).toEqual([...Array(10).keys()]);
    });
});
