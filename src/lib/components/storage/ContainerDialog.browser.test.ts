import { describe, expect, it } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { CELLAR } from '#lib/shared/dependencies.js';
import type { StorageContainerDTO } from '#lib/shared/dto.js';
import { show, toast } from '../../../test/browser/render.svelte';
import { answerRequests, apiRefusal } from '../../../test/browser/requests';
import { navigation } from '../../../test/browser/sveltekit.svelte';
import { ContainerDraft } from './container-draft.svelte';
import ContainerDialog from './ContainerDialog.svelte';

const creation = page.getByRole('dialog', { name: 'Add new storage container' });
const edition = page.getByRole('dialog', { name: 'Edit storage container' });
const confirmation = page.getByRole('dialog', { name: 'Confirm' });
const name = page.getByRole('textbox', { name: 'Container name' });
const caseName = (index: number) => page.getByRole('textbox', { name: 'Case name' }).nth(index);
const capacity = (index: number) => page.getByRole('textbox', { name: 'Capacity:' }).nth(index);
const button = (name: string) => page.getByRole('button', { name });

const updatedAt = '2026-12-01T10:00:00.000Z';
const container = (cases = 2): StorageContainerDTO => ({
    id: 'rack',
    name: 'Rack',
    parentContainerId: null,
    createdAt: new Date(updatedAt),
    updatedAt: new Date(updatedAt),
    cases: Array.from({ length: cases }, (_, index) => ({
        id: `case-${index + 1}`,
        name: `Rack${index + 1}`,
        capacity: 5,
        containerId: 'rack',
        bottles: 0,
        colors: []
    }))
});

const showDialog = (draft: ContainerDraft) => show(ContainerDialog, { open: true, draft });
const showEdition = () => showDialog(ContainerDraft.edit(container()));

describe('the creation of a container', () => {
    it('sends it once with its cases, then closes and reloads the cellar', async () => {
        const props = await showDialog(ContainerDraft.create());
        const answer = Promise.withResolvers<Response>();
        const sent = answerRequests(answer.promise);
        const cases = page.getByRole('spinbutton', { name: 'Number of cases' });

        await name.fill(' Fridge ');
        // Emptied on the way to another number, the field drops no case.
        await cases.clear();
        await expect.element(caseName(9)).toBeVisible();
        await cases.fill('2');
        await capacity(1).fill('12');
        await button('Create container').click();
        await expect.element(button('Create container')).toBeDisabled();
        await expect.element(button('Cancel')).toBeDisabled();
        await userEvent.keyboard('{Escape}');
        expect(props.open).toBe(true);
        answer.resolve(Response.json({}, { status: 201 }));

        await expect.element(toast('Container created successfully!')).toBeVisible();
        await expect.element(creation).not.toBeInTheDocument();
        expect(props.open).toBe(false);
        expect(navigation.invalidate).toHaveBeenCalledExactlyOnceWith(CELLAR);
        expect(sent).toEqual([
            {
                method: 'POST',
                url: '/api/storage-containers',
                body: { name: 'Fridge', cases: ['1', '2'], caseCapacities: [5, 12] }
            }
        ]);
    });

    it('says under each field what the server refuses, until it is corrected', async () => {
        await showDialog(ContainerDraft.create());
        answerRequests(
            apiRefusal(409, 'duplicate_container', { name: 'Rack' }),
            apiRefusal(409, 'duplicate_case', { caseName: 'Rack 21', position: 1 }),
            'lost'
        );

        await name.fill('Rack');
        await button('Create container').click();
        await expect.element(name).toHaveAccessibleDescription(/A container is already named Rack/);
        await name.fill('Rack 2');
        await expect.element(name).not.toHaveAccessibleDescription();
        await caseName(1).fill('1');
        await button('Create container').click();
        const refusal = page.getByText(/Two cases would be named Rack 21/);
        await expect.element(refusal).toBeVisible();
        await expect.element(caseName(1)).toHaveAttribute('aria-invalid', 'true');
        await expect.element(caseName(0)).not.toHaveAttribute('aria-invalid');
        await caseName(1).fill('2');
        await expect.element(refusal).not.toBeInTheDocument();
        await button('Create container').click();

        await expect.element(toast('Failed to create container. Please try again.')).toBeVisible();
        await expect.element(name).toHaveValue('Rack 2');
        await expect.element(button('Create container')).toBeEnabled();
        expect(navigation.invalidate).not.toHaveBeenCalled();
    });

    it('asks for a capacity left empty, and sends nothing without it', async () => {
        await showDialog(ContainerDraft.create());
        const sent = answerRequests();
        const message = page.getByText('Enter a whole number of bottles between 1 and 1,000.');

        await name.fill('Rack');
        await capacity(2).clear();
        await button('Create container').click();

        await expect.element(message).toBeVisible();
        await expect.element(capacity(2)).toHaveAttribute('aria-invalid', 'true');
        await capacity(2).fill('6');
        await expect.element(message).not.toBeInTheDocument();
        expect(sent).toEqual([]);
    });
});

describe('the edition of a container', () => {
    it('sends every case, those added and without those removed', async () => {
        await showEdition();
        const sent = answerRequests(Response.json({}));

        await name.fill('Shelf');
        await button('Remove the case Shelf1').click();
        await button('+ Add case').click();
        await caseName(1).fill(' top');
        await button('Update container').click();

        await expect.element(toast('Container updated successfully!')).toBeVisible();
        await expect.element(edition).not.toBeInTheDocument();
        expect(navigation.invalidate).toHaveBeenCalledExactlyOnceWith(CELLAR);
        expect(sent).toEqual([
            {
                method: 'PUT',
                url: '/api/storage-containers/rack',
                body: {
                    name: 'Shelf',
                    cases: ['2', ' top'],
                    caseCapacities: [5, 5],
                    caseIds: ['case-2', null],
                    updatedAt
                }
            }
        ]);
    });

    it('keeps the draft when the container cannot be saved, and says why', async () => {
        await showEdition();
        answerRequests(
            apiRefusal(409, 'container_changed', { updatedAt }),
            new Response('<html>', { status: 502 }),
            'lost'
        );

        await name.fill('Shelf');
        for (const reason of [
            /This container was changed elsewhere/,
            /Something went wrong on the server/,
            'Failed to update container. Please try again.'
        ]) {
            await button('Update container').click();
            await expect.element(toast(reason)).toBeVisible();
            await expect.element(button('Update container')).toBeEnabled();
        }

        await expect.element(name).toHaveValue('Shelf');
        expect(navigation.invalidate).not.toHaveBeenCalled();
    });

    it('says that it holds more cases than a container can have', async () => {
        await showDialog(ContainerDraft.edit(container(500)));
        const sent = answerRequests();

        await button('+ Add case').click();
        await button('Update container').click();

        await expect.element(toast('Some values are invalid.')).toBeVisible();
        expect(sent).toEqual([]);
    });

    it('sends nothing once cancelled', async () => {
        const props = await showEdition();

        await name.fill('Shelf');
        await button('Cancel').click();

        await expect.element(edition).not.toBeInTheDocument();
        expect(props.open).toBe(false);
    });
});

describe('the deletion of a container', () => {
    it('sends it once confirmed, then closes and reloads the cellar', async () => {
        await showEdition();
        const sent = answerRequests(new Response(null, { status: 204 }));

        await name.fill('Shelf');
        await button('Delete container').click();
        await expect
            .element(confirmation)
            .toMatchTextContent('delete the container "Rack" and all its cases?');
        await confirmation.getByRole('button', { name: 'Cancel' }).click();
        await expect.element(confirmation).not.toBeInTheDocument();
        expect(sent).toEqual([]);
        await button('Delete container').click();
        await confirmation.getByRole('button', { name: 'Delete' }).click();

        await expect.element(toast('Container deleted successfully!')).toBeVisible();
        await expect.element(edition).not.toBeInTheDocument();
        expect(navigation.invalidate).toHaveBeenCalledExactlyOnceWith(CELLAR);
        expect(sent).toMatchObject([{ method: 'DELETE', url: '/api/storage-containers/rack' }]);
    });

    it('says why the container stays, and can be asked again', async () => {
        await showEdition();
        answerRequests(
            apiRefusal(409, 'case_holds_bottles', { caseName: 'Rack2', bottles: 2 }),
            'lost'
        );

        for (const reason of [
            /The case Rack2 still holds 2 bottles in the cellar/,
            'Failed to delete container. Please try again.'
        ]) {
            await button('Delete container').click();
            await confirmation.getByRole('button', { name: 'Delete' }).click();
            await expect.element(toast(reason)).toBeVisible();
            await expect.element(edition).toBeVisible();
            await expect.element(button('Delete container')).toBeEnabled();
        }
        expect(navigation.invalidate).not.toHaveBeenCalled();
    });
});
