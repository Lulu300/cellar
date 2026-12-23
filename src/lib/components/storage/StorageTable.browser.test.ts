import { describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import type { StorageContainerDTO } from '#lib/shared/dto.js';
import { show } from '../../../test/browser/render.svelte';
import StorageGrid from './StorageGrid.svelte';
import StorageTable from './StorageTable.svelte';

const button = (name: string) => page.getByRole('button', { name });

const container = (name: string, cases: number): StorageContainerDTO => ({
    id: name,
    name,
    parentContainerId: null,
    createdAt: new Date(0),
    updatedAt: new Date(0),
    cases: Array.from({ length: cases }, (_, index) => ({
        ...{ id: `${name}${index + 1}`, name: `${name}${index + 1}`, containerId: name },
        ...{ capacity: 6, bottles: 0, colors: [] }
    }))
});
const containers = [container('Rack', 2), container('Shelf', 1), container('Fridge', 0)];

const common = () => ({
    containers,
    highlighted: new Set(['Shelf1']),
    marks: new Map(),
    onOpen: vi.fn(),
    onEdit: vi.fn() as ((container: StorageContainerDTO) => void) | undefined
});

/** The table, line by line: the names of the cases that each one holds, or its text. */
const lines = () =>
    [...document.querySelectorAll('tr')].map((row) =>
        [...row.cells].map((cell) => {
            const text = cell.querySelector('td .sr-only') ?? cell;
            return text.textContent.trim().split(/[:(\s]/)[0];
        })
    );

describe('StorageTable', () => {
    it('lines the cases up by position, a column or a row for each container', async () => {
        const props = await show(StorageTable, { ...common(), containersAsColumns: true });

        expect(lines()).toEqual([
            ['Case', 'Rack', 'Shelf', 'Fridge'],
            ['1', 'Rack1', 'Shelf1', '—'],
            ['2', 'Rack2', '—', '—']
        ]);
        props.containersAsColumns = false;

        await expect.poll(lines).toEqual([
            ['Container', '1', '2'],
            ['Rack', 'Rack1', 'Rack2'],
            ['Shelf', 'Shelf1', '—'],
            ['Fridge', '—', '—']
        ]);
    });

    it.each([true, false])(
        'opens the case and edits the container clicked (as columns: %s)',
        async (containersAsColumns) => {
            const props = await show(StorageTable, { ...common(), containersAsColumns });

            await button('Shelf1: 0 of 6 bottles, holds the wine shown').click();
            expect(props.onOpen).toHaveBeenCalledExactlyOnceWith(containers[1].cases[0]);
            await button('Edit the container Rack').click();
            // A container without a case offers to add its first one.
            await button('+ Add case (Fridge)').click();
            expect(vi.mocked(props.onEdit!).mock.calls).toEqual([[containers[0]], [containers[2]]]);
            props.onEdit = undefined;

            await expect.element(button('Edit the container Rack')).not.toBeInTheDocument();
        }
    );
});

describe('StorageGrid', () => {
    it('opens the case and edits the container clicked', async () => {
        const props = await show(StorageGrid, common());

        await button('Shelf1: 0 of 6 bottles, holds the wine shown').click();
        await button('Edit the container Rack').click();

        expect(props.onOpen).toHaveBeenCalledExactlyOnceWith(containers[1].cases[0]);
        expect(props.onEdit).toHaveBeenCalledExactlyOnceWith(containers[0]);
        props.onEdit = undefined;
        await expect.element(button('Edit the container Rack')).not.toBeInTheDocument();
    });
});
