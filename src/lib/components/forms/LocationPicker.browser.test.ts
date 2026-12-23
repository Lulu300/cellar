import { describe, expect, it } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { show, toast } from '../../../test/browser/render.svelte';
import { answerRequests, apiRefusal } from '../../../test/browser/requests';
import { navigation, page as appPage } from '../../../test/browser/sveltekit.svelte';
import LocationPicker from './LocationPicker.svelte';

const combobox = (name: string) => page.getByRole('combobox', { name });
const appellation = combobox('Appellation *');
const country = combobox('Country');
const region = combobox('Region');

const bordeaux = { regionId: 'bordeaux', countryId: 'france' };
const appellations = [
    { id: 'margaux', name: 'Margaux', ...bordeaux },
    { id: 'graves', name: 'Graves', ...bordeaux },
    { id: 'barolo', name: 'Barolo', regionId: 'piedmont', countryId: 'italy' }
];

async function showPicker(appellationId = '', answer = Response.json(appellations)) {
    const references = {
        ...appPage.data.references,
        countries: [
            { id: 'france', name: 'France' },
            { id: 'italy', name: 'Italy' }
        ],
        regions: [
            { id: 'bordeaux', name: 'Bordeaux', countryId: 'france', countryName: 'France' },
            { id: 'piedmont', name: 'Piedmont', countryId: 'italy', countryName: 'Italy' }
        ]
    };
    appPage.data = { ...appPage.data, references };
    const sent = answerRequests(answer);
    const props = await show(LocationPicker, { appellationId });
    await expect.element(appellation).toBeVisible();
    return { props, sent };
}

async function choose(field: typeof country, name: string) {
    await field.fill(name);
    await userEvent.keyboard('{Enter}');
    await expect.element(field).toHaveValue(name);
}

const offered = async (field: typeof country) => {
    await field.click();
    const names = page
        .getByRole('listbox')
        .getByRole('option')
        .elements()
        .map((option) => option.textContent.trim());
    await userEvent.keyboard('{Escape}');
    return names.filter((name) => name !== 'Clear selection' && !name.startsWith('+'));
};

describe('LocationPicker', () => {
    it('shows the country and region of the appellation, and keeps them once it is cleared', async () => {
        const { props } = await showPicker('barolo');

        await expect.element(appellation).toHaveValue('Barolo');
        await expect.element(country).toHaveValue('Italy');
        await expect.element(region).toHaveValue('Piedmont');
        for (const field of [country, region]) await expect.element(field).toBeDisabled();
        await appellation.click();
        await page.getByRole('option', { name: 'Clear selection' }).click();

        expect(props.appellationId).toBe('');
        for (const field of [country, region]) await expect.element(field).toBeEnabled();
        await expect.element(country).toHaveValue('Italy');
        await expect.element(region).toHaveValue('Piedmont');
        expect(await offered(appellation)).toEqual(['Barolo']);
    });

    it('narrows the regions and the appellations to the country and the region chosen', async () => {
        const { props } = await showPicker();

        expect(await offered(appellation)).toEqual(['Margaux', 'Graves', 'Barolo']);
        await choose(region, 'Piedmont');
        await expect.element(country).toHaveValue('Italy');
        expect(await offered(appellation)).toEqual(['Barolo']);
        await choose(country, 'France');
        await expect.element(region).toHaveValue('');
        expect(await offered(region)).toEqual(['Bordeaux']);
        expect(await offered(appellation)).toEqual(['Margaux', 'Graves']);
        await choose(appellation, 'Graves');

        expect(props.appellationId).toBe('graves');
        await expect.element(region).toHaveValue('Bordeaux');
    });

    it('creates a country, its region, then an appellation of this region', async () => {
        const { props, sent } = await showPicker();
        const create = async (field: typeof country, row: { id: string; name: string }) => {
            answerRequests(Response.json(row));
            await field.fill(row.name);
            await userEvent.keyboard('{Enter}');
        };
        const reloaded = (times: number) =>
            expect.poll(() => navigation.invalidate).toHaveBeenCalledTimes(times);
        const spain = { id: 'spain', name: 'Spain' };
        const rioja = { id: 'rioja', name: 'Rioja', countryId: 'spain', countryName: 'Spain' };
        // The page data that the form loads again after each creation
        const reload = (rows: Partial<typeof appPage.data.references>) =>
            navigation.invalidate.mockImplementationOnce(async () => {
                const references = { ...appPage.data.references, ...rows };
                appPage.data = { ...appPage.data, references };
            });

        reload({ countries: [spain] });
        await create(country, spain);
        await reloaded(1);
        reload({ regions: [rioja] });
        await create(region, rioja);
        await reloaded(2);
        await expect.element(country).toHaveValue('Spain');
        await create(appellation, {
            ...{ id: 'alta', name: 'Rioja Alta' },
            ...{ regionId: 'rioja', countryId: 'spain' }
        });

        await expect.poll(() => props.appellationId).toBe('alta');
        await expect.element(region).toHaveValue('Rioja');
        await expect.element(region).toBeDisabled();
        expect(sent.slice(1)).toEqual([
            { method: 'POST', url: '/api/countries', body: { name: 'Spain' } },
            { method: 'POST', url: '/api/regions', body: { name: 'Rioja', countryId: 'spain' } },
            {
                method: 'POST',
                url: '/api/appellations',
                body: { name: 'Rioja Alta', regionId: 'rioja' }
            }
        ]);
    });

    it('keeps the country chosen while a region of another one was being created', async () => {
        await showPicker();
        await choose(country, 'France');
        const late = Promise.withResolvers<Response>();
        answerRequests(late.promise);

        await region.fill('Central Valley');
        await userEvent.keyboard('{Enter}');
        await choose(country, 'Italy');
        const created = { id: 'french', name: 'Central Valley', countryId: 'france' };
        navigation.invalidate.mockImplementationOnce(async () => {
            const { references } = appPage.data;
            const regions = [...references.regions, { ...created, countryName: 'France' }];
            appPage.data = { ...appPage.data, references: { ...references, regions } };
        });
        late.resolve(Response.json(created));
        await expect.poll(() => navigation.invalidate).toHaveBeenCalledOnce();
        await new Promise(requestAnimationFrame);

        await expect.element(country).toHaveValue('Italy');
        await expect.element(region).toHaveValue('');
    });

    it('gives up a new region once another country is chosen, where it can be created too', async () => {
        const { sent } = await showPicker();
        await choose(country, 'France');
        const late = Promise.withResolvers<Response>();
        answerRequests(late.promise);

        await region.fill('Central Valley');
        await userEvent.keyboard('{Enter}');
        await choose(country, 'Italy');
        await expect.element(region).toHaveValue('');
        answerRequests(apiRefusal(409, 'duplicate_name'));
        await region.fill('Central Valley');
        await userEvent.keyboard('{Enter}');
        await expect.poll(() => sent).toHaveLength(3);
        late.resolve(Response.json({ id: 'french', name: 'Central Valley', countryId: 'france' }));
        await expect.poll(() => navigation.invalidate).toHaveBeenCalledOnce();
        await new Promise(requestAnimationFrame);

        await expect.element(country).toHaveValue('Italy');
        await expect.element(region).toHaveValue('Central Valley');
        expect(sent.slice(1).map(({ body }) => body)).toEqual([
            { name: 'Central Valley', countryId: 'france' },
            { name: 'Central Valley', countryId: 'italy' }
        ]);
    });

    it('offers no new region without a country, nor a new appellation without a region', async () => {
        await showPicker();
        const create = page.getByRole('option', { name: /^\+ Add/ });

        for (const field of [region, appellation]) {
            await field.click();
            await expect.element(page.getByRole('listbox')).toBeVisible();
            await expect.element(create).not.toBeInTheDocument();
            await userEvent.keyboard('{Escape}');
        }
        await country.click();
        await expect.element(create).toBeVisible();
    });

    it.each([
        ['refused', () => apiRefusal(409, 'duplicate_appellation'), /already has an appellation/],
        ['lost', () => 'lost' as const, /server could not be reached/]
    ])('keeps the name of an appellation whose creation is %s', async (_, answer, message) => {
        const { props } = await showPicker();
        await choose(region, 'Bordeaux');
        answerRequests(answer());

        await appellation.fill('Pauillac');
        await userEvent.keyboard('{Enter}');

        await expect.element(toast(message)).toBeVisible();
        await expect.element(appellation).toHaveValue('Pauillac');
        expect(props.appellationId).toBe('');
    });

    it('says that the appellations could not be loaded, and keeps the one of the wine', async () => {
        const { props } = await showPicker('margaux', apiRefusal(500, 'internal_error'));

        await expect.element(toast(/The appellations could not be loaded/)).toBeVisible();
        await expect.element(appellation).toBeEnabled();
        expect(props.appellationId).toBe('margaux');
    });
});
