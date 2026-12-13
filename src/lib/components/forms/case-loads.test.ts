import { describe, expect, it, vi } from 'vitest';
import { CaseLoads } from './case-loads.svelte.js';

describe('CaseLoads', () => {
    it('distinguishes A’s eleventh case from A1’s first in the picker and after the choice', async () => {
        const data = {
            '/api/storage-cases': [
                { id: 'one', name: 'A11', containerId: 'a', capacity: 6 },
                { id: 'two', name: 'A11', containerId: 'a1', capacity: 6 },
                { id: 'three', name: 'A12', containerId: 'a', capacity: 6 }
            ],
            '/api/storage-containers': [
                { id: 'a', name: 'Column A' },
                { id: 'a1', name: 'A1' }
            ],
            '/api/storage-occupancy': {}
        };
        const loads = new CaseLoads();
        vi.stubGlobal('fetch', (path: keyof typeof data) => Response.json(data[path]));
        try {
            await loads.load();
        } finally {
            vi.unstubAllGlobals();
        }
        expect(loads.cases.map(({ name }) => name)).toEqual(['A11 · A', 'A11 · A1', 'A12']);
        expect(loads.find('two')?.name).toBe('A11 · A1');
        expect(loads.byContainer[0].cases[0].name).toBe('A11 · A');
    });
});
