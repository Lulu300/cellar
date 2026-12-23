import type { ComponentProps } from 'svelte';
import { describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { chooseFiles } from '../../../test/browser/files';
import { removeShown, show, toast } from '../../../test/browser/render.svelte';
import {
    actionRefusal,
    actionSuccess,
    answerRequests,
    apiRefusal
} from '../../../test/browser/requests';
import { navigation, page as appPage } from '../../../test/browser/sveltekit.svelte';
import type { WineFormSource } from './form-sources';
import WineDefinitionForm from './WineDefinitionForm.svelte';

const combobox = (name: string) => page.getByRole('combobox', { name });
const textbox = (name: string) => page.getByRole('textbox', { name });
const button = (name: string) => page.getByRole('button', { name });
const name = textbox('Wine name *');
const save = button('Save wine');
const addBottle = button('Save & add bottle');
const preview = page.getByRole('img', { name: 'Wine preview' });

const stored: WineFormSource = {
    id: 'wine',
    name: 'Clos du Test',
    producerId: 'mas',
    appellationId: 'margaux',
    classificationId: null,
    typeId: 'still',
    colorId: 'red',
    website: 'https://clos.example',
    description: 'Fruity',
    imageId: 'label',
    rating: 4.5,
    targetQuantity: 6,
    grapeVarieties: ['Merlot', 'Malbec']
};

async function showForm(props: Partial<ComponentProps<typeof WineDefinitionForm>> = {}) {
    const references = {
        ...appPage.data.references,
        producers: [{ id: 'mas', name: 'Mas du Test' }],
        wineTypes: [{ id: 'still', name: 'Still' }],
        wineColors: [{ id: 'red', name: 'Red' }],
        wineClassifications: [{ id: 'grand', name: 'Grand cru' }],
        countries: [{ id: 'france', name: 'France' }],
        regions: [{ id: 'bordeaux', name: 'Bordeaux', countryId: 'france', countryName: 'France' }]
    };
    appPage.data = { ...appPage.data, references } as typeof appPage.data;
    const sent = answerRequests(
        Response.json([
            { id: 'margaux', name: 'Margaux', regionId: 'bordeaux', countryId: 'france' }
        ])
    );
    const [onSaved, onCancel] = [vi.fn(), vi.fn()];
    await show(WineDefinitionForm, {
        wine: null,
        duplicate: false,
        thisOpening: () => () => true,
        onSaved,
        onCancel,
        ...props
    });
    await expect.element(combobox('Appellation *')).toBeVisible();
    /** What the form sent after its opening. */
    const later = () => sent.slice(1);
    return { later, onSaved, onCancel };
}

async function choose(field: string, value: string) {
    await combobox(field).fill(value);
    await userEvent.keyboard('{Enter}');
    await expect.element(combobox(field)).toHaveValue(value);
}

/** The fields without which nothing is sent. */
async function fillRequired() {
    await name.fill('Clos du Test');
    await chooseRequired();
}
async function chooseRequired() {
    await choose('Appellation *', 'Margaux');
    await choose('Type *', 'Still');
    await choose('Color *', 'Red');
}

/** Chooses a photo of the disk, as it is. */
async function choosePhoto() {
    const canvas = new OffscreenCanvas(40, 20);
    // Without a context, it has no image to give
    canvas.getContext('2d');
    const file = new File([await canvas.convertToBlob()], 'new.png', { type: 'image/png' });
    await chooseFiles(button('Choose a file'), file);
    await button('Use this photo').click();
    await expect.element(preview).toBeVisible();
}

const fields = (body: unknown) =>
    Object.fromEntries((body as URLSearchParams | FormData).entries());
const uploaded = () => Response.json({ imageId: 'photo', url: '/uploads/wines/photo.jpg' });
const definition = { id: 'saved', name: 'Clos du Test', imageId: null as string | null };

describe('WineDefinitionForm for a new wine', () => {
    it('sends the wine typed once, and says that a bottle follows', async () => {
        const { later, onSaved } = await showForm();
        const answer = Promise.withResolvers<Response>();
        answerRequests(answer.promise);

        await fillRequired();
        await choose('Producer', 'Mas du Test');
        await choose('Classification', 'Grand cru');
        await textbox('Rating (1-5)').fill('4,5');
        await textbox('Target quantity').fill('6');
        await addBottle.click();
        await expect.element(button('Saving…')).toBeDisabled();
        await expect.element(save).toBeDisabled();
        answer.resolve(actionSuccess({ definition }));

        await expect.poll(() => onSaved.mock.calls).toEqual([[definition, true, true]]);
        expect(later()).toMatchObject([{ method: 'POST', url: '/wines?/createWine' }]);
        expect(fields(later()[0].body)).toMatchObject({
            name: 'Clos du Test',
            producerId: 'mas',
            appellationId: 'margaux',
            typeId: 'still',
            colorId: 'red',
            classificationId: 'grand',
            rating: '4,5',
            targetQuantity: '6',
            imageId: ''
        });
    });

    // BUG-59: Enter pressed the first submit button of the form, "Save & add bottle".
    it('is saved once by Enter as by its main button', async () => {
        const { later, onSaved } = await showForm();
        await fillRequired();
        const answer = Promise.withResolvers<Response>();
        answerRequests(answer.promise);

        await name.click();
        await userEvent.keyboard('{Enter}');
        await expect.element(button('Saving…')).toBeDisabled();
        await expect.element(addBottle).toBeVisible();
        await userEvent.keyboard('{Enter}');
        answer.resolve(actionSuccess({ definition }));

        await expect.poll(() => onSaved).toHaveBeenCalledOnce();
        expect(onSaved).toHaveBeenCalledWith(definition, false, true);
        expect(later()).toHaveLength(1);
    });

    it('goes on with its first bottle by Enter too, when that is its only button', async () => {
        const { onSaved } = await showForm({ firstBottle: true });
        await fillRequired();
        answerRequests(actionSuccess({ definition }));

        await name.click();
        await userEvent.keyboard('{Enter}');

        await expect.poll(() => onSaved.mock.calls).toEqual([[definition, true, true]]);
    });

    it('sends nothing without the required fields, and names each one', async () => {
        const { later } = await showForm();

        await save.click();

        await expect.element(toast('Some values are invalid.')).toBeVisible();
        await expect.element(name).toHaveFocus();
        for (const field of [
            name,
            ...['Appellation *', 'Type *', 'Color *'].map((label) => combobox(label))
        ]) {
            await expect.element(field).toHaveAccessibleDescription('Required.');
        }
        expect(later()).toEqual([]);
        await name.fill('Clos');
        await expect.element(name).not.toHaveAccessibleDescription();
        await save.click();
        // Its list stays closed, as it would hide the message.
        await expect.element(combobox('Appellation *')).toHaveFocus();
        await expect.element(page.getByRole('listbox')).not.toBeInTheDocument();
        // Its message is still read once the list was opened, then closed.
        await combobox('Type *').click();
        await expect.element(page.getByRole('listbox')).toBeVisible();
        await userEvent.tab();
        await expect.element(page.getByRole('listbox')).not.toBeInTheDocument();
        await expect.element(combobox('Type *')).toHaveAccessibleDescription('Required.');
    });

    it('keeps what was typed when the server refuses it or is lost, to save again', async () => {
        const { onSaved } = await showForm();
        await fillRequired();
        await textbox('Website').fill('https://clos.example');
        const details = [{ path: 'website', message: 'In English, for the logs' }];
        answerRequests(
            actionRefusal(422, 'invalid_body', details),
            'lost',
            actionSuccess({ definition })
        );

        await save.click();
        await expect
            .element(textbox('Website'))
            .toHaveAccessibleDescription('This value is not valid.');
        await expect.element(textbox('Website')).toHaveFocus();
        await textbox('Website').fill('https://other.example');
        await save.click();
        await expect.element(toast(/Something went wrong on the server/)).toBeVisible();
        await expect.element(name).toHaveValue('Clos du Test');
        await expect.element(textbox('Website')).toHaveValue('https://other.example');
        await expect.element(combobox('Color *')).toHaveValue('Red');
        expect(onSaved).not.toHaveBeenCalled();
        await save.click();

        await expect.poll(() => onSaved.mock.calls).toEqual([[definition, false, true]]);
    });

    it('creates the producer, type, colour and classification that the lists lack', async () => {
        const { later } = await showForm();
        const created = [
            ['Producer', 'producers'],
            ['Type *', 'wine-types'],
            ['Color *', 'wine-colors'],
            ['Classification', 'wine-classifications']
        ] as const;

        for (const [field, list] of created) {
            answerRequests(Response.json({ id: `new-${list}`, name: `New ${list}` }));
            await combobox(field).fill(`New ${list}`);
            await userEvent.keyboard('{Enter}');
            await expect.poll(() => later().at(-1)?.url).toBe(`/api/${list}`);
        }

        await expect.poll(() => navigation.invalidate).toHaveBeenCalledTimes(created.length);
        expect(later()).toEqual(
            created.map(([, list]) => ({
                method: 'POST',
                url: `/api/${list}`,
                body: { name: `New ${list}` }
            }))
        );
        const chosen = fields(new FormData(document.querySelector('form')!));
        expect(chosen).toMatchObject({
            producerId: 'new-producers',
            typeId: 'new-wine-types',
            colorId: 'new-wine-colors',
            classificationId: 'new-wine-classifications'
        });
    });

    // BUG-65
    it('says that a refused name was not added, with the other messages of its field', async () => {
        const { later } = await showForm();
        const type = combobox('Type *');
        const appellation = combobox('Appellation *');
        answerRequests(apiRefusal(409, 'duplicate_name'), 'lost');

        await type.fill('Orange');
        await userEvent.keyboard('{Enter}');
        await expect.element(type).toHaveAccessibleDescription('Not added');
        await combobox('Region').fill('Bordeaux');
        await userEvent.keyboard('{Enter}');
        await appellation.fill('Pauillac');
        await userEvent.keyboard('{Enter}');
        await expect
            .element(appellation)
            .toHaveAccessibleDescription(/^Select an appellation .* Not added$/);
        await name.fill('Clos du Test');
        await save.click();

        // Not added, so without the value that the wine needs
        await expect.element(type).toHaveAccessibleDescription('Required. Not added');
        await expect.element(appellation).toHaveAccessibleDescription('Required. Not added');
        await expect.element(appellation).toHaveFocus();
        expect(later()).toHaveLength(2);
        await type.fill('Still');
        await userEvent.keyboard('{Enter}');
        await expect.element(type).not.toHaveAccessibleDescription();
    });

    it('starts from a wish, and always goes on with its first bottle when asked to', async () => {
        const { later, onSaved, onCancel } = await showForm({
            draft: { name: 'Clos Wished', imageId: 'label' },
            imageUrl: '/uploads/wines/label.jpg',
            firstBottle: true
        });
        answerRequests(actionSuccess({ definition }));

        await expect.element(preview).toHaveAttribute('src', '/uploads/thumbs/label.jpg');
        await expect.element(save).not.toBeInTheDocument();
        await expect.element(name).toHaveValue('Clos Wished');
        await chooseRequired();
        await addBottle.click();

        await expect.poll(() => onSaved.mock.calls).toEqual([[definition, true, true]]);
        expect(fields(later()[0].body)).toMatchObject({ name: 'Clos Wished', imageId: 'label' });
        await button('Cancel').click();
        expect(onCancel).toHaveBeenCalledOnce();
    });
});

describe('the photo of WineDefinitionForm', () => {
    it('is stored once, before the wine, even when the wine is refused first', async () => {
        const { later, onSaved } = await showForm();
        await fillRequired();
        await choosePhoto();
        answerRequests(
            uploaded(),
            actionRefusal(409, 'missing_reference'),
            actionSuccess({ definition: { ...definition, imageId: 'photo' } })
        );

        await save.click();
        await expect.element(toast(/An item it refers to no longer exists/)).toBeVisible();
        await save.click();

        await expect.poll(() => onSaved).toHaveBeenCalledOnce();
        expect(later().map(({ url }) => url)).toEqual([
            '/api/upload/image',
            '/wines?/createWine',
            '/wines?/createWine'
        ]);
        for (const { body } of later().slice(1)) {
            expect(fields(body)).toMatchObject({ imageId: 'photo' });
        }
    });

    it('keeps the wine from being sent when it is refused, and can be sent again', async () => {
        const { later, onSaved } = await showForm();
        await fillRequired();
        await choosePhoto();
        answerRequests(apiRefusal(413, 'body_too_large'));

        await save.click();

        await expect.element(toast('The request is too large.')).toBeVisible();
        await expect.element(save).toBeEnabled();
        await expect.element(preview).toBeVisible();
        expect(later()).toHaveLength(1);
        expect(onSaved).not.toHaveBeenCalled();
    });

    it('is deleted when the form closes without the wine that it was sent for', async () => {
        const { later } = await showForm();
        await fillRequired();
        await choosePhoto();
        answerRequests(uploaded(), 'lost', new Response(null, { status: 204 }));

        await save.click();
        await expect.element(toast(/Something went wrong on the server/)).toBeVisible();
        await removeShown();

        await expect
            .poll(() => later().at(-1))
            .toEqual({
                method: 'DELETE',
                url: '/api/admin/images',
                body: { imageIds: ['photo'] }
            });
    });

    // BUG-47: the wine was still sent once the photo had arrived.
    it('is deleted without creating the wine when the form was closed during its upload', async () => {
        let open = true;
        const { later, onSaved } = await showForm({ thisOpening: () => () => open });
        await fillRequired();
        await choosePhoto();
        const upload = Promise.withResolvers<Response>();
        answerRequests(upload.promise, new Response(null, { status: 204 }));

        await save.click();
        await expect.poll(later).toHaveLength(1);
        open = false;
        await removeShown();
        upload.resolve(uploaded());

        await expect.poll(later).toHaveLength(2);
        expect(later()[1]).toEqual({
            method: 'DELETE',
            url: '/api/admin/images',
            body: { imageIds: ['photo'] }
        });
        expect(onSaved).not.toHaveBeenCalled();
    });
});

describe('WineDefinitionForm for a wine', () => {
    it('sends the wine edited with what the form does not show', async () => {
        const { later, onSaved } = await showForm({
            wine: stored,
            imageUrl: '/uploads/wines/label.jpg'
        });
        answerRequests(actionSuccess({ definition }));

        await expect.element(addBottle).not.toBeInTheDocument();
        await expect.element(textbox('Rating (1-5)')).toHaveValue('4.5');
        await textbox('Description').fill('Fruity and round');
        await button('Update wine').click();

        await expect.poll(() => onSaved.mock.calls).toEqual([[definition, false, true]]);
        expect(later()).toMatchObject([{ url: '/wines?/updateWine' }]);
        const body = later()[0].body as URLSearchParams;
        expect(body.getAll('grapeVarieties')).toEqual(['Merlot', 'Malbec']);
        expect(fields(body)).toMatchObject({
            id: 'wine',
            name: 'Clos du Test',
            appellationId: 'margaux',
            description: 'Fruity and round',
            imageId: 'label',
            targetQuantity: '6'
        });
    });

    it('sends a copy as a new wine', async () => {
        const { later, onSaved } = await showForm({ wine: stored, duplicate: true });
        answerRequests(actionSuccess({ definition }));

        await button('Duplicate wine').click();

        await expect.poll(() => onSaved.mock.calls).toEqual([[definition, false, true]]);
        expect(later()).toMatchObject([{ url: '/wines?/createWine' }]);
        const body = later()[0].body as URLSearchParams;
        expect(fields(body)).not.toHaveProperty('id');
        expect(body.getAll('grapeVarieties')).toEqual(['Merlot', 'Malbec']);
        expect(fields(body)).toMatchObject({ imageId: 'label', website: stored.website });
    });
});
