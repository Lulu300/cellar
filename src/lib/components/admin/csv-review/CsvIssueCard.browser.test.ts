import { describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import type { CsvAnswer, CsvIssueDTO, CsvReviewDTO } from '#lib/shared/dto.js';
import { show } from '../../../../test/browser/render.svelte';
import CsvIssueCard from './CsvIssueCard.svelte';

const issueOf = (issue: Partial<CsvIssueDTO>): CsvIssueDTO => ({
    key: 'key',
    kind: 'reference',
    table: 'wineDefinitions',
    open: true,
    count: 1,
    rows: [{ file: 'wines.csv', row: 3 }],
    sample: {},
    ...issue
});

/** A region that the cellar lacks, named within a country that it lacks too. */
const region = issueOf({
    column: 'regionName',
    value: 'Bordeau',
    target: 'regions',
    parentTarget: 'countries',
    creatable: true,
    problem: { code: 'unknown_reference', column: 'regionName', name: 'Bordeau' }
});

const wineOf = (id: string, name: string, more = {}): CsvReviewDTO['wines'][number] => ({
    wine: { id },
    name,
    producer: null,
    appellation: null,
    region: null,
    classification: null,
    type: null,
    color: null,
    rating: null,
    grapeVarieties: [],
    description: null,
    ...more
});
const red = wineOf('red', 'Clos du Test', { producer: 'Domaine', color: 'Red', rating: 4 });
const white = {
    ...wineOf('', 'Clos du Test', { color: 'White' }),
    wine: { file: 'wines.csv', row: 7 }
};
const other = wineOf('other', 'Another Wine');

async function showCard(issue: CsvIssueDTO, answer?: CsvAnswer, suggested = false) {
    const onAnswer = vi.fn();
    const review: CsvReviewDTO = {
        open: true,
        issues: [issue],
        unlisted: 0,
        names: {
            countries: [{ name: 'France' }, { name: 'Spain' }],
            regions: [
                { name: 'Rioja', parent: 'Spain' },
                { name: 'Bordeaux', parent: 'France' }
            ]
        },
        wines: [red, white, other]
    };
    const props = await show(CsvIssueCard, { issue, review, answer, suggested, onAnswer });
    return { onAnswer, props };
}

const choice = (name: string | RegExp) => page.getByRole('radio', { name });

describe('CsvIssueCard', () => {
    describe('for a name that the cellar lacks', () => {
        it('takes a name of the cellar, with its parent', async () => {
            const { onAnswer } = await showCard(region);

            await choice('Take a value of the cellar').click();
            expect(onAnswer).not.toHaveBeenCalled();
            await page.getByRole('combobox', { name: 'Take a value of the cellar' }).click();
            await page.getByRole('option', { name: 'Bordeaux (France)' }).click();

            expect(onAnswer).toHaveBeenCalledExactlyOnceWith({
                action: 'set',
                value: 'Bordeaux',
                parent: 'France'
            });
        });

        it('creates it once it has a parent, under the name corrected', async () => {
            const { onAnswer } = await showCard(region);

            await choice('Create').click();
            const name = page.getByRole('textbox', { name: 'Create' });
            await expect.element(name).toHaveValue('Bordeau');
            await name.fill(' Bordelais ');
            await page.getByRole('combobox', { name: 'Country' }).click();
            expect(onAnswer).not.toHaveBeenCalled();
            await userEvent.keyboard('fra{ArrowDown}{Enter}');

            expect(onAnswer).toHaveBeenCalledExactlyOnceWith({
                action: 'create',
                value: 'Bordelais',
                parent: 'France'
            });
        });

        it('creates at once the one that needs no parent', async () => {
            const { onAnswer } = await showCard(
                issueOf({ column: 'typeName', value: 'Still', creatable: true })
            );

            await choice('Create').click();

            expect(onAnswer).toHaveBeenCalledExactlyOnceWith({ action: 'create', value: 'Still' });
        });

        it.each(['Take a value of the cellar', 'Create'])(
            'takes the answer back while the value of "%s" is missing',
            async (name) => {
                const { onAnswer } = await showCard(
                    { ...region, open: false },
                    { action: 'ignore' }
                );

                await choice(name).click();

                await expect.element(choice(name)).toBeChecked();
                expect(onAnswer).toHaveBeenCalledExactlyOnceWith(undefined);
            }
        );

        it('takes the answer back once the value chosen is cleared', async () => {
            const { onAnswer } = await showCard(
                { ...region, open: false },
                { action: 'set', value: 'Rioja', parent: 'Spain' }
            );

            await page.getByRole('combobox', { name: 'Take a value of the cellar' }).click();
            await page.getByRole('option', { name: 'Clear selection' }).click();

            expect(onAnswer).toHaveBeenCalledExactlyOnceWith(undefined);
        });

        it('takes the answer back once the name to create is cleared', async () => {
            const { onAnswer, props } = await showCard(
                { ...region, open: false },
                { action: 'create', value: 'Bordelais', parent: 'France' }
            );
            const name = page.getByRole('textbox', { name: 'Create' });

            await name.fill('');
            await userEvent.keyboard('{Tab}');
            expect(onAnswer).toHaveBeenCalledExactlyOnceWith(undefined);
            props.answer = undefined;

            await expect.element(choice('Create')).toBeChecked();
            await expect.element(name).toHaveValue('');
        });

        it('can leave the cell blank, or its rows out', async () => {
            const { onAnswer } = await showCard({ ...region, count: 25 });

            await choice('Leave blank').click();
            await choice('Ignore these 25 rows').click();

            expect(onAnswer.mock.calls).toEqual([
                [{ action: 'set', value: '' }],
                [{ action: 'ignore' }]
            ]);
            await expect
                .element(page.getByText('wines.csv: row 3 · and 24 more rows'))
                .toBeVisible();
        });

        it('offers neither a blank to a column that needs a value, nor to create what it cannot', async () => {
            await showCard({ ...region, required: true, creatable: false });

            await expect.element(choice('Take a value of the cellar')).toBeVisible();
            await expect.element(choice('Leave blank')).not.toBeInTheDocument();
            await expect.element(choice('Create')).not.toBeInTheDocument();
        });

        it.each<[string, CsvAnswer, string, string, string]>([
            [
                'a name taken',
                { action: 'set', value: 'Rioja', parent: 'Spain' },
                'Take a value of the cellar',
                'combobox',
                'Rioja (Spain)'
            ],
            [
                'a name to create',
                { action: 'create', value: 'Bordelais', parent: 'France' },
                'Create',
                'textbox',
                'Bordelais'
            ]
        ])('shows the answer given: %s', async (_answer, answer, name, role, value) => {
            await showCard({ ...region, open: false }, answer, true);

            await expect.element(choice(name)).toBeChecked();
            await expect.element(page.getByRole(role, { name })).toHaveValue(value);
            await expect.element(page.getByText('Settled', { exact: true })).toBeVisible();
            await expect
                .element(page.getByText('Pre-filled from your previous imports'))
                .toBeVisible();
        });
    });

    describe('for bottles whose wine is not sure', () => {
        const bottles = issueOf({
            kind: 'wine',
            table: 'wineBottles',
            value: 'Clos du Test',
            wines: [red, white],
            problem: { code: 'several_wines', name: 'Clos du Test' }
        });

        it('tells the wines of the same name apart, and takes the one chosen', async () => {
            const { onAnswer } = await showCard(bottles);

            await expect
                .element(choice(/Domaine/))
                .toHaveAccessibleName('Clos du Test · Domaine Red · rated 4/5');
            await choice('Clos du Test White · added by this import, row 7 of wines.csv').click();

            expect(onAnswer).toHaveBeenCalledExactlyOnceWith({
                action: 'wine',
                wine: { file: 'wines.csv', row: 7 }
            });
        });

        it('takes the answer back while no other wine is chosen', async () => {
            const { onAnswer } = await showCard(bottles, { action: 'wine', wine: { id: 'red' } });

            await choice('Another wine').click();

            await expect.element(choice('Another wine')).toBeChecked();
            expect(onAnswer).toHaveBeenCalledExactlyOnceWith(undefined);
        });

        it('takes the answer back once the other wine is cleared', async () => {
            const { onAnswer } = await showCard(bottles, { action: 'wine', wine: { id: 'other' } });

            await page.getByRole('combobox', { name: 'Another wine' }).click();
            await page.getByRole('option', { name: 'Clear selection' }).click();

            expect(onAnswer).toHaveBeenCalledExactlyOnceWith(undefined);
        });

        it('takes any other wine of the cellar', async () => {
            const { onAnswer, props } = await showCard(bottles);

            await choice('Another wine').click();
            expect(onAnswer).not.toHaveBeenCalled();
            await page.getByRole('combobox', { name: 'Another wine' }).click();
            await userEvent.keyboard('another{ArrowDown}{Enter}');

            const answer = { action: 'wine', wine: { id: 'other' } } as const;
            expect(onAnswer).toHaveBeenCalledExactlyOnceWith(answer);
            props.answer = answer;
            await expect.element(choice('Another wine')).toBeChecked();
            await expect
                .element(page.getByRole('combobox', { name: 'Another wine' }))
                .toHaveValue('Another Wine');
        });

        it('says which row to settle first', async () => {
            await showCard({
                ...bottles,
                wines: [],
                problem: { code: 'unknown_wine', name: 'Clos du Test' },
                pending: { file: 'wines.csv', row: 7 }
            });

            await expect
                .element(page.getByText(/^This wine is row 7 of wines.csv, still to settle/))
                .toBeVisible();
        });
    });

    describe('for a value that the column does not take', () => {
        const vintage = issueOf({
            kind: 'cell',
            table: 'wineBottles',
            column: 'vintage',
            value: '2O21',
            problem: { code: 'invalid', column: 'vintage' }
        });

        it('takes the value once corrected', async () => {
            const { onAnswer, props } = await showCard(vintage);

            await choice('Correct the value').click();
            const correction = page.getByRole('textbox', { name: 'Correct the value' });
            await expect.element(correction).toHaveValue('2O21');
            expect(onAnswer).not.toHaveBeenCalled();
            await correction.fill(' 2021 ');
            await userEvent.keyboard('{Tab}');

            const answer = { action: 'set', value: '2021' } as const;
            expect(onAnswer).toHaveBeenCalledExactlyOnceWith(answer);
            props.answer = answer;
            await expect.element(choice('Correct the value')).toBeChecked();
            await expect.element(correction).toHaveValue('2021');
        });

        it('is no longer ignored once a correction is chosen', async () => {
            const { onAnswer } = await showCard({ ...vintage, open: false }, { action: 'ignore' });

            await choice('Correct the value').click();
            await expect.element(choice('Correct the value')).toBeChecked();

            expect(onAnswer).toHaveBeenCalledExactlyOnceWith(undefined);
        });

        it('takes a correction typed before at once when it is chosen again', async () => {
            const { onAnswer, props } = await showCard(vintage, { action: 'set', value: '2021' });
            const correct = choice('Correct the value');
            await expect.element(correct).toBeChecked();
            props.answer = { action: 'ignore' };
            await expect.element(correct).not.toBeChecked();

            await correct.click();

            expect(onAnswer).toHaveBeenCalledExactlyOnceWith({ action: 'set', value: '2021' });
        });

        it('takes the answer back once the correction is cleared', async () => {
            const { onAnswer } = await showCard(
                { ...vintage, open: false },
                { action: 'set', value: '2021' }
            );

            await page.getByRole('textbox', { name: 'Correct the value' }).fill('');
            await userEvent.keyboard('{Tab}');

            expect(onAnswer).toHaveBeenCalledExactlyOnceWith(undefined);
            await expect.element(choice('Correct the value')).toBeChecked();
        });

        it('can be left blank only when the column can be', async () => {
            const { onAnswer, props } = await showCard(vintage);

            await choice('Leave blank').click();
            expect(onAnswer).toHaveBeenCalledExactlyOnceWith({ action: 'set', value: '' });
            props.issue = { ...vintage, required: true };

            await expect.element(choice('Leave blank')).not.toBeInTheDocument();
        });
    });

    it('can only ignore a row that no answer mends', async () => {
        const { onAnswer } = await showCard(
            issueOf({ kind: 'row', problem: { code: 'uneven_row', values: 3, columns: 2 } })
        );

        await expect
            .element(page.getByRole('heading'))
            .toHaveTextContent('The row has 3 values, the header 2 columns');
        await expect.element(page.getByText(/^Nothing else can be done here/)).toBeVisible();
        expect(page.getByRole('radio').elements()).toHaveLength(1);
        await choice('Ignore this row').click();

        expect(onAnswer).toHaveBeenCalledExactlyOnceWith({ action: 'ignore' });
    });
});
