import { describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { CELLAR } from '#lib/shared/dependencies.js';
import { auth } from '#lib/stores/auth.svelte.js';
import { show, toast } from '../../../test/browser/render.svelte';
import {
    actionRefusal,
    actionSuccess,
    answerRequests,
    apiRefusal
} from '../../../test/browser/requests';
import { navigation, page as appPage } from '../../../test/browser/sveltekit.svelte';
import type { BottleFormSource } from './form-sources';
import WineBottleForm from './WineBottleForm.svelte';

const combobox = (name: string) => page.getByRole('combobox', { name });
const textbox = (name: string) => page.getByRole('textbox', { name });
const button = (name: string) => page.getByRole('button', { name });
const option = (name: string) => page.getByRole('option', { name });
const wine = combobox('Wine *');
const format = combobox('Format *');
const quantity = textbox('Number of bottles *');
const storageCase = combobox('Storage case');
const save = button('Save bottle');
const another = button('Save & add another');

const wines = [
    { id: 'clos', name: 'Clos', producer: null, color: 'Rouge', appellationName: 'Margaux' },
    { id: 'mas', name: 'Mas', producer: 'Neuf', color: 'Blanc', appellationName: 'Bandol' }
];
const cases = ['A1', 'A2'].map((name) => ({
    id: name.toLowerCase(),
    name,
    capacity: 6,
    containerId: 'a'
}));

/** What the form loads when it opens, in the order it asks: the cases, the wines, the barcode. */
const loads = () => [
    Response.json(cases),
    Response.json([{ id: 'a', name: 'A' }]),
    Response.json({ a1: 5 })
];
const nextBarcode = () => Response.json({ barcode: 'WINE000012' });
const noAutomaticBarcode = () => apiRefusal(409, 'barcode_generation_off');
/** Where the bottles of a wine are, asked once it is chosen. */
const locations = (definitionId: string) =>
    Response.json({ definitionId, totalBottles: 0, locations: [] });

const stored: BottleFormSource = {
    id: 'bottle',
    definitionId: 'clos',
    originId: null,
    formatId: 'magnum',
    vintage: 2018,
    optimum: null,
    drinkFrom: null,
    drinkBefore: null,
    purchasePrice: 12.5,
    purchaseDate: '2024-03-05T10:00:00.000Z',
    currentValue: null,
    currentValueDate: null,
    storageCaseId: 'a1',
    storageCase: { name: 'A1' },
    notes: 'From the fair',
    barcode: 'WINE000007',
    availability: 'available',
    consumedDate: null
};

async function showForm({
    bottle = null,
    duplicate = false,
    answers = bottle && !duplicate
        ? [...loads(), Response.json(wines)]
        : [...loads(), Response.json(wines), noAutomaticBarcode()]
}: {
    bottle?: BottleFormSource | null;
    duplicate?: boolean;
    answers?: Parameters<typeof answerRequests>;
} = {}) {
    const references = {
        ...appPage.data.references,
        wineFormats: [
            { id: 'standard', name: '75 cl' },
            { id: 'magnum', name: 'Magnum' }
        ],
        origins: [{ id: 'fair', name: 'Wine fair' }]
    };
    appPage.data = { ...appPage.data, references };
    const sent = answerRequests(...answers);
    const onSaved = vi.fn();
    const thisOpening = () => () => true;
    await show(WineBottleForm, { bottle, duplicate, thisOpening, onSaved, onCancel: vi.fn() });
    await expect.element(wine).toBeVisible();
    await expect.poll(() => sent.length).toBe(answers.length);
    /** What the form sent after its opening. */
    const later = () => sent.slice(answers.length);
    return { later, onSaved };
}

async function choose(field: typeof wine, name: string) {
    await field.fill(name);
    await userEvent.keyboard('{ArrowDown}{Enter}');
    await expect.element(field).toHaveValue(name);
}

/** The wine and the format, without which nothing is sent. */
async function fillRequired() {
    answerRequests(locations('clos'));
    await choose(wine, 'Clos');
    await choose(format, 'Magnum');
}

const fields = (body: unknown) => Object.fromEntries(body as URLSearchParams | FormData);

describe('WineBottleForm for new bottles', () => {
    it('sends the purchase typed once, and says that another one follows', async () => {
        const { later, onSaved } = await showForm();
        await fillRequired();
        const answer = Promise.withResolvers<Response>();
        answerRequests(answer.promise);

        await textbox('Vintage (year)').fill('2019');
        await quantity.fill('2');
        await choose(storageCase, 'A2');
        await page.getByText('Origin, purchase and value').click();
        await choose(combobox('Origin (store/source)'), 'Wine fair');
        await textbox('Purchase price (€)').fill('12,50');
        await textbox('Purchase date').fill('03/05/2024');
        await textbox('Barcode').fill(' OLD-7 ');
        await another.click();
        await expect.element(button('Saving…')).toBeDisabled();
        await expect.element(save).toBeDisabled();
        answer.resolve(actionSuccess({ bottles: [{ id: 'one' }, { id: 'two' }] }));

        await expect
            .poll(() => onSaved.mock.calls)
            .toEqual([[[{ id: 'one' }, { id: 'two' }], true, true]]);
        const [, sent] = later();
        expect(sent).toMatchObject({ method: 'POST', url: '/wines?/createBottles' });
        expect(fields(sent.body)).toMatchObject({
            definitionId: 'clos',
            formatId: 'magnum',
            vintage: '2019',
            quantity: '2',
            storageCaseId: 'a2',
            originId: 'fair',
            purchasePrice: '12,50',
            purchaseDate: '2024-03-05',
            barcode: ' OLD-7 ',
            availability: 'available',
            next: 'another'
        });
    });

    // BUG-59: Enter pressed the first submit button of the form, "Save & add another".
    it('is saved once by Enter as by its main button', async () => {
        const { later, onSaved } = await showForm();
        await fillRequired();
        const answer = Promise.withResolvers<Response>();
        answerRequests(answer.promise);

        await quantity.click();
        await userEvent.keyboard('{Enter}');
        await expect.element(button('Saving…')).toBeDisabled();
        await expect.element(another).toBeVisible();
        await userEvent.keyboard('{Enter}');
        answer.resolve(actionSuccess({ bottles: [] }));

        await expect.poll(() => onSaved).toHaveBeenCalledOnce();
        expect(onSaved).toHaveBeenCalledWith([], false, true);
        // The bottles that the wine has already, then one save
        expect(later()).toHaveLength(2);
    });

    it('has its buttons reached from the keyboard in the order shown', async () => {
        await showForm();

        await userEvent.tab();
        await expect.element(wine).toHaveFocus();
        (button('Cancel').element() as HTMLElement).focus();
        for (const next of [another, save]) {
            await userEvent.tab();
            await expect.element(next).toHaveFocus();
        }
    });

    it('keeps what was typed when the server refuses it or is lost, to save again', async () => {
        const { onSaved } = await showForm();
        await fillRequired();
        await choose(storageCase, 'A1');
        await quantity.fill('2');
        answerRequests(
            actionRefusal(409, 'case_full', { caseName: 'A1', capacity: 6, bottles: 7 }),
            'lost',
            actionSuccess({ bottles: [{ id: 'one' }] })
        );

        await save.click();
        const refusal = /The case A1 has 6 places: it cannot hold 7 bottles in the cellar/;
        await expect.element(toast(refusal)).toBeVisible();
        await expect.element(storageCase).toHaveAccessibleDescription(refusal);
        await expect.element(storageCase).toHaveFocus();
        await choose(storageCase, 'A2');
        await expect.element(storageCase).not.toHaveAccessibleDescription(refusal);
        await save.click();
        await expect.element(toast(/Something went wrong on the server/)).toBeVisible();
        for (const [field, value] of [
            [wine, 'Clos'],
            [format, 'Magnum'],
            [quantity, '2'],
            [storageCase, 'A2']
        ] as const) {
            await expect.element(field).toHaveValue(value);
        }
        expect(onSaved).not.toHaveBeenCalled();
        await save.click();

        await expect.poll(() => onSaved.mock.calls).toEqual([[[{ id: 'one' }], false, true]]);
    });

    it('locks its fields while the save runs, and leaves Cancel', async () => {
        await showForm();
        await fillRequired();
        const answer = Promise.withResolvers<Response>();
        answerRequests(answer.promise);
        const field = quantity.element();

        await another.click();

        await expect.element(page.getByRole('status')).toHaveFocus();
        expect(field.closest('[inert]')).not.toBeNull();
        await expect.element(button('Cancel')).toBeEnabled();
        answer.resolve(actionRefusal(503, 'writes_held'));
        await expect.element(another).toHaveFocus();
        expect(field.closest('[inert]')).toBeNull();
    });

    it('sends a split between cases, and shows why it is refused until it changes', async () => {
        const { later } = await showForm();
        await fillRequired();
        await quantity.fill('4');
        await button('Split between cases').click();
        const refusal = 'The case A2 has 6 places: it cannot hold 7 bottles in the cellar.';
        answerRequests(
            actionRefusal(409, 'case_full', { caseName: 'A2', capacity: 6, bottles: 7 })
        );

        await save.click();
        await expect.element(page.getByText(refusal).last()).toBeVisible();
        const sent = fields(later().at(-1)!.body);
        expect(JSON.parse(sent.allocations as string)).toEqual([
            { caseId: 'a1', quantity: 1 },
            { caseId: 'a2', quantity: 3 }
        ]);
        expect(sent).not.toHaveProperty('storageCaseId');
        const count = page.getByRole('spinbutton', { name: /^A2/ });
        await expect.element(count).toHaveAttribute('aria-invalid', 'true');
        await count.fill('2');

        await expect.element(count).toHaveAttribute('aria-invalid', 'false');
        await expect.element(save).toBeDisabled();
    });

    it('sends nothing without a wine, and asks for it under its field', async () => {
        const { later } = await showForm();

        await save.click();
        await expect.element(toast('Some values are invalid.')).toBeVisible();
        await expect.element(wine).toHaveFocus();
        await expect.element(wine).toHaveAccessibleDescription('Required.');
        await expect.element(format).toHaveAccessibleDescription('Required.');
        expect(later()).toEqual([]);
        answerRequests(locations('clos'));
        await choose(wine, 'Clos');

        await expect.element(wine).not.toHaveAccessibleDescription();
        await expect.element(format).toHaveAccessibleDescription('Required.');
    });

    it('asks for an end after the start of the drinking window, until either changes', async () => {
        await showForm();
        await fillRequired();
        const year = new Date().getFullYear();
        const yearOf = (group: string) =>
            page.getByRole('group', { name: group }).getByRole('combobox', { name: 'Year' });
        const chooseYear = async (group: string, value: number) => {
            await yearOf(group).click();
            await page.getByRole('option', { name: String(value) }).click();
        };
        answerRequests(actionRefusal(400, 'window_ends_before_start'));

        await page.getByText('Drinking window', { exact: true }).click();
        await chooseYear('From', year + 2);
        await chooseYear('Before the end of', year + 1);
        await save.click();
        const refusal = /The drinking window ends before it starts/;
        await expect.element(yearOf('From')).toHaveAccessibleDescription(refusal);
        await expect.element(yearOf('From')).toHaveFocus();
        await chooseYear('Before the end of', year + 3);

        await expect.element(yearOf('From')).not.toHaveAccessibleDescription(refusal);
    });

    it('creates an origin and a format that the lists lack', async () => {
        const { later } = await showForm();
        const create = async (field: typeof wine, name: string) => {
            // The lists loaded again have it ask for the next barcode again.
            answerRequests(Response.json({ id: `new-${name}`, name }), noAutomaticBarcode());
            navigation.invalidate.mockImplementationOnce(async () => {
                const { references } = appPage.data;
                const row = { id: `new-${name}`, name };
                appPage.data = {
                    ...appPage.data,
                    references: {
                        ...references,
                        wineFormats: [...references.wineFormats, row],
                        origins: [...references.origins, row]
                    }
                };
            });
            await field.fill(name);
            await userEvent.keyboard('{Enter}');
            await expect
                .poll(() => Object.values(fields(new FormData(document.querySelector('form')!))))
                .toContain(`new-${name}`);
            expect(navigation.invalidate).toHaveBeenLastCalledWith(CELLAR);
        };

        await create(format, 'Jeroboam');
        await page.getByText('Origin, purchase and value').click();
        await create(combobox('Origin (store/source)'), 'Auction');

        expect(later().filter(({ method }) => method === 'POST')).toEqual([
            { method: 'POST', url: '/api/wine-formats', body: { name: 'Jeroboam' } },
            { method: 'POST', url: '/api/origins', body: { name: 'Auction' } }
        ]);
        const chosen = new FormData(document.querySelector('form')!);
        expect(chosen.get('formatId')).toBe('new-Jeroboam');
        expect(chosen.get('originId')).toBe('new-Auction');
    });

    it('tells two wines of the same name apart, with a link to the one chosen', async () => {
        const answers = [
            ...loads(),
            Response.json([wines[0], { ...wines[0], id: 'other', color: 'Blanc' }]),
            noAutomaticBarcode()
        ];
        await showForm({ answers });
        answerRequests(locations('other'));

        await wine.click();
        await option('Clos · Blanc · Margaux').click();

        await expect.element(page.getByText(/^Blanc · Margaux ·/)).toBeVisible();
        await expect
            .element(page.getByRole('link', { name: 'View wine page' }))
            .toHaveAttribute('href', '/wines/other');
    });

    it('says that the wines could not be loaded', async () => {
        await showForm({ answers: [...loads(), 'lost', noAutomaticBarcode()] });

        await expect.element(toast('Failed to load wines. Please try again.')).toBeVisible();
    });
});

describe('WineBottleForm for a bottle', () => {
    it('sends only what changed of a bottle drunk, which leaves its case', async () => {
        const { later, onSaved } = await showForm({ bottle: stored });
        answerRequests(actionSuccess({ bottles: [{ id: 'bottle' }] }));

        await expect.element(textbox('Consumed date')).toBeDisabled();
        await combobox('Availability').click();
        await option('Consumed').click();
        await expect
            .element(page.getByText('A consumed bottle takes no room in a case. It was in A1.'))
            .toBeVisible();
        await textbox('Consumed date').fill('12/24/2024');
        await textbox('Notes').fill('With friends');
        await button('Update bottle').click();

        await expect.poll(() => onSaved.mock.calls).toEqual([[[{ id: 'bottle' }], false, true]]);
        expect(later()).toMatchObject([{ method: 'POST', url: '/wines?/updateBottle' }]);
        expect(fields(later()[0].body)).toEqual({
            id: 'bottle',
            availability: 'consumed',
            consumedDate: '2024-12-24',
            notes: 'With friends'
        });
    });

    it('puts a bottle back in its former case once it is available again', async () => {
        const drunk = { ...stored, availability: 'consumed', consumedDate: '2024-12-24' };
        const { later } = await showForm({
            bottle: drunk as BottleFormSource,
            answers: [Response.json(wines)]
        });
        await expect.element(storageCase).not.toBeInTheDocument();
        answerRequests(...loads(), actionSuccess({ bottles: [{ id: 'bottle' }] }));

        await combobox('Availability').click();
        await option('Available').click();
        await expect.element(storageCase).toHaveValue('A1');
        await button('Update bottle').click();

        await expect.poll(later).toHaveLength(loads().length + 1);
        expect(fields(later().at(-1)!.body)).toEqual({
            id: 'bottle',
            availability: 'available'
        });
    });

    it('sends a copy as a new bottle, without the barcode of the first', async () => {
        const { later, onSaved } = await showForm({
            bottle: stored,
            duplicate: true,
            answers: [...loads(), locations('clos'), Response.json(wines), nextBarcode()]
        });
        answerRequests(actionSuccess({ bottles: [{ id: 'copy' }] }));

        await expect.element(another).not.toBeInTheDocument();
        await button('Duplicate bottle').click();

        await expect.poll(() => onSaved).toHaveBeenCalledOnce();
        expect(later()).toMatchObject([{ url: '/wines?/createBottles' }]);
        const sent = fields(later()[0].body);
        expect(sent).toMatchObject({
            definitionId: 'clos',
            vintage: '2018',
            storageCaseId: 'a1',
            quantity: '1',
            notes: 'From the fair'
        });
        expect(sent).not.toHaveProperty('id');
        expect(sent).not.toHaveProperty('barcode');
    });
});

describe('the barcode of WineBottleForm', () => {
    const barcode = page.getByRole('textbox', { name: /^Barcode/ });

    it('is the next one for a bottle in the cellar, and typed for another', async () => {
        await showForm({ answers: [...loads(), Response.json(wines), nextBarcode()] });

        await expect.element(barcode).toHaveAccessibleName('Barcode (auto-generated)');
        await expect.element(barcode).toBeDisabled();
        await expect
            .element(barcode)
            .toHaveAccessibleDescription('Next barcode will be: WINE000012');
        await combobox('Availability').click();
        await option('Out of cellar').click();
        await barcode.fill('OLD-7');
        await combobox('Availability').click();
        await option('Available').click();
        await expect.element(barcode).toBeDisabled();
        await expect.element(barcode).toHaveValue('');
        await combobox('Availability').click();
        await option('Out of cellar').click();

        await expect.element(barcode).toHaveValue('OLD-7');
    });

    it('says why there is no next one, until one is typed', async () => {
        const answers = [...loads(), Response.json(wines), apiRefusal(409, 'barcode_range')];
        await showForm({ answers });
        const refusal = 'This barcode prefix has no number left: choose another prefix.';

        await expect.element(barcode).toHaveAccessibleDescription(refusal);
        await barcode.fill('OLD-7');

        await expect.element(barcode).not.toHaveAccessibleDescription();
    });

    it('is asked for again once logged in, when the session had expired', async () => {
        const answers = [...loads(), Response.json(wines), apiRefusal(401, 'unauthenticated')];
        await showForm({ answers });
        await expect.element(barcode).toHaveAccessibleDescription(/Your session has expired/);
        auth.markLoggedOut();
        answerRequests(Response.json({ valid: true }), nextBarcode());

        await auth.authenticate('code');

        await expect
            .element(barcode)
            .toHaveAccessibleDescription('Next barcode will be: WINE000012');
    });
});
