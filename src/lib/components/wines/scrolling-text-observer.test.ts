import { afterEach, describe, expect, it, vi } from 'vitest';
import { observeScrollingText } from './scrolling-text-observer';

afterEach(() => {
    vi.unstubAllGlobals();
});

describe('observeScrollingText', () => {
    it('shares one ResizeObserver, batches reads before writes, and cancels trailing rAF on cleanup', () => {
        let observerCallback: ResizeObserverCallback | null = null;
        const observed = new Set<Element>();
        const instances: unknown[] = [];

        class FakeResizeObserver {
            constructor(callback: ResizeObserverCallback) {
                observerCallback = callback;
                instances.push(this);
            }
            observe(target: Element) {
                observed.add(target);
            }
            unobserve(target: Element) {
                observed.delete(target);
            }
            disconnect() {
                observed.clear();
            }
        }

        const frames = new Map<number, FrameRequestCallback>();
        let nextFrame = 1;
        const cancelAnimationFrame = vi.fn((id: number) => {
            frames.delete(id);
        });
        vi.stubGlobal('ResizeObserver', FakeResizeObserver);
        vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
            const id = nextFrame++;
            frames.set(id, cb);
            return id;
        });
        vi.stubGlobal('cancelAnimationFrame', cancelAnimationFrame);

        const el = () => ({}) as Element;
        const [outerA, innerA, outerB, innerB] = [el(), el(), el(), el()];
        const events: string[] = [];

        const stopA = observeScrollingText(outerA, innerA, () => {
            events.push('readA');
            return () => events.push('writeA');
        });
        const stopB = observeScrollingText(outerB, innerB, () => {
            events.push('readB');
            return () => events.push('writeB');
        });

        expect(instances).toHaveLength(1);
        expect(observed.size).toBe(4);

        // Trigger both pairs in one batch: all reads run before any write
        observerCallback!(
            [
                { target: outerA } as ResizeObserverEntry,
                { target: innerA } as ResizeObserverEntry,
                { target: outerB } as ResizeObserverEntry
            ],
            instances[0] as ResizeObserver
        );
        expect(frames.size).toBe(1);
        const queued = [...frames.values()];
        frames.clear();
        for (const cb of queued) cb(0);
        expect(events).toEqual(['readA', 'readB', 'writeA', 'writeB']);

        // Queue another frame, then clean up all listeners before it runs: rAF is cancelled
        observerCallback!(
            [{ target: outerA } as ResizeObserverEntry],
            instances[0] as ResizeObserver
        );
        expect(frames.size).toBe(1);
        stopA();
        expect(cancelAnimationFrame).toHaveBeenCalledTimes(1);
        expect(frames.size).toBe(0);
        stopB();
        expect(observed.size).toBe(0);
    });
});
