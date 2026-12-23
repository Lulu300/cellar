import type { ComponentProps } from 'svelte';
import { describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { show, toast } from '../../../test/browser/render.svelte';
import { actionRefusal, actionSuccess, answerRequests } from '../../../test/browser/requests';
import { page as appPage } from '../../../test/browser/sveltekit.svelte';
import WineDefinitionDialog from './WineDefinitionDialog.svelte';

const dialog = page.getByRole('dialog');
const name = dialog.getByRole('textbox', { name: 'Wine name *' });
const button = (name: string) => dialog.getByRole('button', { name });

type Props = ComponentProps<typeof WineDefinitionDialog>;

const clos = {
    id: 'clos',
    name: 'Clos du Test',
    producerId: null,
    appellationId: 'chinon',
    classificationId: null,
    typeId: 'still',
    colorId: 'red',
    imageId: 'label',
    rating: 4,
    targetQuantity: 6,
    grapeVarieties: ['Cabernet franc']
};

/** Shows the dialog, whose form asks for the appellations each time it opens. */
function showDialog(props: Partial<Props>, ...answers: Parameters<typeof answerRequests>) {
    appPage.data = {
        ...appPage.data,
        references: {
            ...appPage.data.references,
            wineTypes: [{ id: 'still', name: 'Still' }],
            wineColors: [{ id: 'red', name: 'Red' }]
        }
    };
    const sent = answerRequests(...answers);
    return show(WineDefinitionDialog, { open: true, onSaved: vi.fn(), ...props } as Props).then(
        (props) => ({ props, sent })
    );
}

const appellations = () =>
    Response.json([
        {
            id: 'chinon',
            name: 'Chinon',
            regionId: 'loire',
            regionName: 'Loire',
            countryId: 'france',
            countryName: 'France'
        }
    ]);
const saved = (id = 'clos') => actionSuccess({ definition: { id, imageId: 'label' } });
const fields = (body: unknown) => Object.fromEntries(body as URLSearchParams);

describe('WineDefinitionDialog', () => {
    it('edits a wine, then closes and tells the page', async () => {
        const { props, sent } = await showDialog(
            { editDefinition: clos, imageUrl: '/uploads/wines/label.jpg' },
            appellations(),
            saved()
        );

        await expect.element(dialog).toHaveAccessibleName('Edit wine');
        await expect.element(name).toHaveValue('Clos du Test');
        await expect.element(button('Save & add bottle')).not.toBeInTheDocument();
        await name.fill('Clos du Test 2020');
        await button('Update wine').click();

        await expect.element(dialog).not.toBeInTheDocument();
        expect(props.open).toBe(false);
        expect(props.onSaved).toHaveBeenCalledExactlyOnceWith(
            { id: 'clos', imageId: 'label' },
            false
        );
        expect(sent[1].url).toBe('/wines?/updateWine');
        expect(fields(sent[1].body)).toMatchObject({ id: 'clos', name: 'Clos du Test 2020' });
    });

    it('creates another wine from the one duplicated', async () => {
        const { props, sent } = await showDialog(
            { editDefinition: clos, duplicateMode: true },
            appellations(),
            saved('copy')
        );

        await expect.element(dialog).toHaveAccessibleName('Duplicate wine');
        await name.fill('Clos du Test, magnum');
        await expect.element(button('Save & add bottle')).not.toBeInTheDocument();
        await button('Duplicate wine').click();

        await expect
            .poll(() => props.onSaved)
            .toHaveBeenCalledExactlyOnceWith({ id: 'copy', imageId: 'label' }, false);
        expect(sent[1].url).toBe('/wines?/createWine');
        expect(fields(sent[1].body)).toMatchObject({ name: 'Clos du Test, magnum' });
        expect(fields(sent[1].body)).not.toHaveProperty('id');
    });

    it('starts a wine from a wish, and stays open with it when the server refuses', async () => {
        const { props } = await showDialog(
            { draft: { ...clos, name: 'Barolo du Test' } as Props['draft'], firstBottle: true },
            appellations(),
            actionRefusal(409, 'duplicate_name'),
            'lost',
            saved()
        );

        await expect.element(dialog).toHaveAccessibleName('Add wine');
        await expect.element(name).toHaveValue('Barolo du Test');
        await expect.element(button('Save wine')).not.toBeInTheDocument();
        await button('Save & add bottle').click();
        await expect.element(toast('An item with this name already exists.')).toBeVisible();
        await button('Save & add bottle').click();
        await expect.element(toast(/Something went wrong/)).toBeVisible();
        await expect.element(name).toHaveValue('Barolo du Test');
        expect(props.onSaved).not.toHaveBeenCalled();
        await button('Save & add bottle').click();

        await expect
            .poll(() => props.onSaved)
            .toHaveBeenCalledExactlyOnceWith({ id: 'clos', imageId: 'label' }, true);
    });

    it('waits for the wine to edit, then gives the focus to its name', async () => {
        const { props } = await showDialog({ loading: true, editDefinition: null });

        await expect.element(dialog).toHaveAccessibleName('Edit wine');
        await expect.element(dialog.getByRole('status')).toHaveTextContent('Loading…');
        await expect.element(button('Close')).toHaveFocus();
        answerRequests(appellations());
        props.editDefinition = clos;
        props.loading = false;

        await expect.element(name).toHaveFocus();
    });

    it('forgets what was typed once cancelled', async () => {
        const { props } = await showDialog(
            { editDefinition: clos },
            appellations(),
            appellations()
        );

        await name.fill('Something else');
        await button('Cancel').click();
        await expect.element(dialog).not.toBeInTheDocument();
        props.open = true;

        await expect.element(name).toHaveValue('Clos du Test');
        expect(props.onSaved).not.toHaveBeenCalled();
    });

    it('leaves the form of another wine open when the first one is saved late', async () => {
        const late = Promise.withResolvers<Response>();
        const { props } = await showDialog(
            { editDefinition: null },
            appellations(),
            late.promise,
            appellations()
        );

        await name.fill('Clos du Test');
        for (const [field, value] of [
            ['Appellation *', 'Chinon'],
            ['Type *', 'Still'],
            ['Color *', 'Red']
        ]) {
            await dialog.getByRole('combobox', { name: field }).fill(value);
            await userEvent.keyboard('{Enter}');
        }
        await button('Save & add bottle').click();
        await expect.element(button('Saving…')).toBeVisible();
        await button('Cancel').click();
        await expect.element(dialog).not.toBeInTheDocument();
        props.editDefinition = { ...clos, id: 'barolo', name: 'Barolo du Test' };
        props.open = true;
        await name.fill('Barolo du Test 2020');
        late.resolve(saved());

        await expect.element(toast('Save wine: saved')).toBeVisible();
        // No bottle dialog over the form of the other wine
        expect(props.onSaved).toHaveBeenCalledExactlyOnceWith(
            { id: 'clos', imageId: 'label' },
            false
        );
        expect(props.open).toBe(true);
        await expect.element(name).toHaveValue('Barolo du Test 2020');
    });
});
