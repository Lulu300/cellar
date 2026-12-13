import { describe, expect, it, vi } from 'vitest';
import { CaseLoads } from './case-loads.svelte.js';

describe('CaseLoads', () => {
    async function loadedCases() {
        const data = {
            '/api/storage-cases': [
                { id: 'one', name: 'A11', containerId: 'a', capacity: 6 },
                { id: 'two', name: 'A11', containerId: 'a1', capacity: 6 },
                { id: 'three', name: 'A12', containerId: 'a', capacity: 6 },
                { id: 'four', name: 'A13', containerId: 'a', capacity: 6 }
            ],
            '/api/storage-containers': [
                { id: 'a', name: 'Column A' },
                { id: 'a1', name: 'A1' }
            ],
            '/api/storage-occupancy': { one: 2, three: 4, four: 6 }
        };
        const loads = new CaseLoads();
        vi.stubGlobal('fetch', (path: keyof typeof data) => Response.json(data[path]));
        try {
            await loads.load();
        } finally {
            vi.unstubAllGlobals();
        }
        return loads;
    }

    it('starts in the chosen case and stays in its container before trying another one', async () => {
        const loads = await loadedCases();
        expect(loads.suggest(6, 'one', ['two'])).toEqual([
            { caseId: 'one', quantity: 4 },
            { caseId: 'three', quantity: 2 }
        ]);
        expect(loads.suggest(7, '', ['three'])).toEqual([
            { caseId: 'three', quantity: 2 },
            { caseId: 'one', quantity: 4 },
            { caseId: 'two', quantity: 1 }
        ]);
    });

    it('skips full cases, leaves a shortage unassigned and honours an explicit request to split', async () => {
        const loads = await loadedCases();
        expect(loads.suggest(20, 'four', [])).toEqual([
            { caseId: 'three', quantity: 2 },
            { caseId: 'one', quantity: 4 },
            { caseId: 'two', quantity: 6 }
        ]);
        expect(loads.suggest(2, 'two', [])).toEqual([
            { caseId: 'two', quantity: 1 },
            { caseId: 'one', quantity: 1 }
        ]);
    });

    it('distinguishes A’s eleventh case from A1’s first in the picker and after the choice', async () => {
        const loads = await loadedCases();
        expect(loads.cases.map(({ name }) => name)).toEqual(['A11 · A', 'A11 · A1', 'A12', 'A13']);
        expect(loads.find('two')?.name).toBe('A11 · A1');
        expect(loads.byContainer[0].cases[0].name).toBe('A11 · A');
    });
});
