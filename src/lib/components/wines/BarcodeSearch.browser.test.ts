import { describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import type { WineListGroupDTO } from '#lib/shared/dto.js';
import { answerCamera, camera, reader } from '../../../test/browser/camera';
import { show, toast } from '../../../test/browser/render.svelte';
import { answerRequests } from '../../../test/browser/requests';
import BarcodeSearch from './BarcodeSearch.svelte';

const field = page.getByRole('textbox', { name: 'Barcode search' });
const button = (name: string | RegExp) => page.getByRole('button', { name });

const bottle = (
    barcode: string | null,
    vintage: number | null = null,
    storageCase: object | null = null
) => ({
    barcode,
    vintage,
    storageCase,
    availability: 'available'
});

const wines = [
    {
        definition: { name: 'Clos du Test' },
        bottles: [
            bottle('CEL0000012', 2019, { name: 'A1', container: { name: 'Rack' } }),
            bottle('CEL0000120'),
            bottle(null)
        ]
    },
    { definition: { name: '' }, bottles: [bottle('CAVE000007')] }
] as unknown as WineListGroupDTO[];

async function showSearch() {
    const onFound = vi.fn();
    const onBottlesChanged = vi.fn();
    const props = await show(BarcodeSearch, { wines, code: '', onFound, onBottlesChanged });
    const found = () =>
        onFound.mock.calls.map(([{ barcode, definition }, partial]) => [
            barcode,
            definition.name,
            partial
        ]);
    return { props, onFound, onBottlesChanged, found };
}

async function scan(code: string) {
    answerCamera(camera().stream);
    reader.inView = code;
    await button('Scan').click();
    await expect.element(field).toHaveValue(code);
    await expect.element(page.getByRole('dialog')).not.toBeInTheDocument();
}

describe('BarcodeSearch', () => {
    it('opens the one bottle whose code holds what was typed', async () => {
        const { found } = await showSearch();

        await field.fill(' cave ');
        await userEvent.keyboard('{Enter}');

        expect(found()).toEqual([['CAVE000007', '', true]]);
    });

    it('offers the bottles that a part of the code finds, and opens the one chosen', async () => {
        const { props, found } = await showSearch();

        await field.fill('CEL');
        await button('Search').click();
        await expect
            .element(page.getByRole('status'))
            .toMatchTextContent('Partial match · 2 results. Choose a bottle.');
        await expect.element(button(/CEL0000120/)).toBeVisible();
        expect(found()).toEqual([]);
        await button(/CEL0000012 Clos du Test \(2019\) · Rack · A1/).click();

        expect(found()).toEqual([['CEL0000012', 'Clos du Test', true]]);
        expect(props.code).toBe('CEL0000012');
        await expect.element(page.getByRole('status')).not.toBeInTheDocument();
    });

    it('says that no bottle has the code, until it is changed', async () => {
        const { onFound } = await showSearch();

        await button('Search').click();
        await expect.element(page.getByRole('alert')).not.toBeInTheDocument();
        await field.fill('UNKNOWN');
        await button('Search').click();
        await expect.element(page.getByRole('alert')).toHaveTextContent('No bottle found');
        await field.fill('UNKNOW');

        await expect.element(page.getByRole('alert')).not.toBeInTheDocument();
        expect(onFound).not.toHaveBeenCalled();
    });

    it('finds nothing with an empty field, not even the only bottle', async () => {
        const { props, onFound } = await showSearch();
        props.wines = [wines[1]];

        await button('Search').click();

        await expect.element(page.getByRole('alert')).not.toBeInTheDocument();
        expect(onFound).not.toHaveBeenCalled();
    });

    it('opens the bottle scanned', async () => {
        const { props, found } = await showSearch();

        await scan('CEL0000012');

        expect(found()).toEqual([['CEL0000012', 'Clos du Test', false]]);
        expect(props.code).toBe('CEL0000012');
    });

    it('asks to confirm the bottle when the camera read only a part of its code', async () => {
        const { found } = await showSearch();

        await scan('CAVE');
        await expect
            .element(page.getByRole('status'))
            .toMatchTextContent('Partial match · 1 result');
        expect(found()).toEqual([]);
        await button(/CAVE000007/).click();
        expect(found()).toEqual([['CAVE000007', '', true]]);

        // Typed again, the same part is enough.
        await field.fill('CAVE');
        await button('Search').click();
        expect(found()).toHaveLength(2);
    });

    it('gives the bulk entry the bottles of the list, and passes on their change', async () => {
        const { onBottlesChanged } = await showSearch();
        const row = { id: 'one', barcode: 'CAVE000007', availability: 'available', vintage: null };
        const sent = answerRequests(Response.json([row]), Response.json([]));

        await button('Bulk entry').click();
        await page.getByRole('textbox', { name: 'Codes (one per line)' }).fill('7');
        await button('Check').click();
        await button(/^Take out of cellar/).click();
        await button('Take 1 bottle out of the cellar').click();

        await expect.element(toast('1 bottle updated')).toBeVisible();
        expect(onBottlesChanged).toHaveBeenCalledOnce();
        expect(sent[0].url).toBe('/api/bottles?barcode=CAVE000007');
    });

    it('offers only the bottles that the list still has, as they are now', async () => {
        const { props, onFound } = await showSearch();
        await field.fill('CEL');
        await button('Search').click();
        await expect.element(button(/CEL0000120/)).toBeVisible();
        const moved = { ...wines[0].bottles[0], storageCase: null };

        // The bulk entry took the second one out, say, and the list loads again.
        props.wines = [{ ...wines[0], bottles: [moved] }];

        await expect.element(button(/CEL0000120/)).not.toBeInTheDocument();
        await expect.element(page.getByRole('status')).toMatchTextContent('1 result');
        await button(/^CEL0000012 Clos du Test \(2019\)$/).click();
        expect(onFound).toHaveBeenCalledWith(
            expect.objectContaining({ barcode: 'CEL0000012', storageCase: null }),
            true
        );
    });

    it('offers a bottle that was not found, once the list has it', async () => {
        const { props, found } = await showSearch();
        props.wines = [wines[0]];
        await field.fill('CAVE000007');
        await button('Search').click();
        await expect.element(page.getByRole('alert')).toHaveTextContent('No bottle found');

        props.wines = wines;

        await expect.element(page.getByRole('alert')).not.toBeInTheDocument();
        await button(/^CAVE000007/).click();
        expect(found()).toEqual([['CAVE000007', '', false]]);
    });

    it('takes the results away once the list has none of them left', async () => {
        const { props } = await showSearch();
        await field.fill('CEL');
        await button('Search').click();
        await expect.element(page.getByRole('status')).toBeVisible();

        props.wines = [wines[1]];

        await expect.element(page.getByRole('status')).not.toBeInTheDocument();
    });
});
