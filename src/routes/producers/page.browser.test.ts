import type { ComponentProps } from 'svelte';
import { describe, expect, it } from 'vitest';
import { page } from 'vitest/browser';
import { CELLAR } from '#lib/shared/dependencies.js';
import { chooseFiles } from '../../test/browser/files';
import { show, toast } from '../../test/browser/render.svelte';
import { actionRefusal, actionSuccess, answerRequests } from '../../test/browser/requests';
import { navigation, page as appPage } from '../../test/browser/sveltekit.svelte';
import ProducersPage from './+page.svelte';

type PageData = ComponentProps<typeof ProducersPage>['data'];
type Producer = PageData['producers'][number];

const producer = (name: string, fields: Partial<Producer> = {}): Producer => ({
    id: name.toLowerCase(),
    name,
    countryId: null,
    countryName: null,
    regionId: null,
    regionName: null,
    website: null,
    contact: null,
    description: null,
    imageId: null,
    wineCount: 0,
    bottleCount: 0,
    consumedCount: 0,
    createdAt: new Date(0),
    updatedAt: new Date(0),
    ...fields
});

const producers = [
    producer('Alpha', { wineCount: 1, bottleCount: 5, consumedCount: 2 }),
    producer('Beta', { wineCount: 3, regionName: 'Loire', countryName: 'France' }),
    producer('Gamma', { wineCount: 2, imageId: 'photo' })
];

function showList(query = '', shown = producers) {
    appPage.url = new URL(`/producers${query}`, location.href);
    return show(ProducersPage, {
        params: {},
        data: {
            ...appPage.data,
            producers: shown,
            imageUrls: new Map([['photo', '/uploads/estate.jpg']])
        } as PageData,
        form: null
    });
}

const names = () =>
    page
        .getByRole('link')
        .elements()
        .map((link) => link.textContent.trim());

/** The query that the page last went to. */
const lastQuery = () => {
    const [url] = (navigation.goto.mock.lastCall ?? []) as unknown[];
    return url instanceof URL ? url.search : undefined;
};

const uploaded = () => Response.json({ imageId: 'new', url: '/uploads/new.jpg' }, { status: 201 });

/** Opens the dialog of a new producer, with a name and a photo of one pixel. */
async function newProducerWithPhoto() {
    const canvas = new OffscreenCanvas(1, 1);
    canvas.getContext('2d');
    const photo = new File([await canvas.convertToBlob()], 'estate.png', { type: 'image/png' });
    await page.getByRole('button', { name: 'New producer' }).click();
    const dialog = page.getByRole('dialog', { name: 'New producer' });
    await dialog.getByRole('textbox', { name: 'Producer name *' }).fill('Delta');
    await chooseFiles(dialog.getByRole('button', { name: 'Choose a file' }), photo);
    await page.getByRole('button', { name: 'Use this photo' }).click();
    await expect.element(dialog.getByRole('img')).toBeVisible();
    return dialog;
}

describe('the photo of a new producer', () => {
    it('is sent once, and stays with the producer saved after a refusal', async () => {
        await showList();
        const saved = producer('Delta', { imageId: 'new' });
        const sent = answerRequests(
            uploaded(),
            actionRefusal(409, 'duplicate_name'),
            actionSuccess({ producer: saved })
        );
        const dialog = await newProducerWithPhoto();

        await dialog.getByRole('button', { name: 'Save' }).click();
        await expect.element(toast('An item with this name already exists.')).toBeVisible();
        await dialog.getByRole('button', { name: 'Save' }).click();

        // Its form closes without deleting it: a third answer is all there is.
        await expect.element(dialog).not.toBeInTheDocument();
        expect(sent.map(({ url }) => url)).toEqual([
            '/api/upload/image',
            '/producers?/createProducer',
            '/producers?/createProducer'
        ]);
        expect((sent[2].body as URLSearchParams).get('imageId')).toBe('new');
    });

    it('is deleted when the form closes on a refused producer', async () => {
        await showList();
        const sent = answerRequests(
            uploaded(),
            actionRefusal(409, 'duplicate_name'),
            Response.json({ success: true })
        );
        const dialog = await newProducerWithPhoto();
        await dialog.getByRole('button', { name: 'Save' }).click();
        await expect.element(toast('An item with this name already exists.')).toBeVisible();

        await dialog.getByRole('button', { name: 'Cancel' }).click();

        await expect
            .poll(() => sent.at(-1))
            .toMatchObject({
                method: 'DELETE',
                url: '/api/admin/images',
                body: { imageIds: ['new'] }
            });
    });
});

describe('the list of the producers', () => {
    it('adds a producer, then opens its page', async () => {
        await showList();
        const added = producer('Delta');
        const sent = answerRequests(actionSuccess({ producer: added }));

        await page.getByRole('button', { name: 'New producer' }).click();
        const dialog = page.getByRole('dialog', { name: 'New producer' });
        await dialog.getByRole('textbox', { name: 'Producer name *' }).fill('Delta');
        await dialog.getByRole('button', { name: 'Save' }).click();

        await expect.element(toast('Producer added')).toBeVisible();
        await expect.element(dialog).not.toBeInTheDocument();
        await expect.poll(() => navigation.goto).toHaveBeenCalledWith('/producers/delta');
        expect(navigation.invalidate).toHaveBeenCalledWith(CELLAR);
        expect(sent).toMatchObject([{ url: '/producers?/createProducer' }]);
    });

    it.each([
        [
            'saved',
            actionSuccess({ producer: producer('Delta') }),
            'New producer: saved',
            [[CELLAR]]
        ],
        [
            'refused',
            actionRefusal(409, 'duplicate_name'),
            'New producer: An item with this name already exists.',
            []
        ]
    ])(
        'tells that a producer was %s once its form is closed, and leaves the one opened since',
        async (_, late, told, reloads) => {
            await showList();
            const answer = Promise.withResolvers<Response>();
            const sent = answerRequests(answer.promise);
            const dialog = page.getByRole('dialog', { name: 'New producer' });
            const name = dialog.getByRole('textbox', { name: 'Producer name *' });

            await page.getByRole('button', { name: 'New producer' }).click();
            await name.fill('Delta');
            await dialog.getByRole('button', { name: 'Save' }).click();
            await expect.poll(() => sent).toHaveLength(1);
            await dialog.getByRole('button', { name: 'Cancel' }).click();
            await expect.element(dialog).not.toBeInTheDocument();
            await page.getByRole('button', { name: 'New producer' }).click();
            await name.fill('Epsilon');
            answer.resolve(late);

            await expect.element(toast(told)).toBeVisible();
            await expect.element(name).toHaveValue('Epsilon');
            await expect.element(dialog).toHaveAttribute('data-state', 'open');
            await expect.poll(() => navigation.invalidate.mock.calls).toEqual(reloads);
            expect(navigation.goto).not.toHaveBeenCalled();
        }
    );

    it('sorts on each column, from the first page, and the other way round once it is sorted', async () => {
        await showList('?page=2');
        const header = (name: string) => page.getByRole('button', { name });
        const direction = () =>
            header('Wines').element().closest('[aria-sort]')?.getAttribute('aria-sort');

        await header('In the cellar').click();
        expect(lastQuery()).toBe('?sort=bottleCount&dir=asc');
        await header('Drunk').click();
        expect(lastQuery()).toBe('?sort=consumedCount&dir=asc');
        await header('Producer').click();
        expect(lastQuery()).toBe('?sort=name&dir=desc');
        await header('Wines').click();
        expect(lastQuery()).toBe('?sort=wineCount&dir=asc');

        appPage.url = new URL('/producers?sort=wineCount&dir=asc', location.href);
        await expect.poll(direction).toBe('ascending');
        expect(names()).toEqual(['Alpha', 'Gamma', 'Beta']);
        await header('Wines').click();
        expect(lastQuery()).toBe('?sort=wineCount&dir=desc');
    });

    it('searches from the first page, in the names and the places', async () => {
        await showList('?page=2');

        await page.getByRole('textbox', { name: 'Search' }).fill('loire');
        await expect.poll(lastQuery).toBe('?search=loire');
        appPage.url = new URL('/producers?search=loire', location.href);

        await expect.element(page.getByRole('link')).toHaveLength(1);
        expect(names()).toEqual(['Beta']);
        await page.getByRole('textbox', { name: 'Search' }).clear();
        await expect.poll(lastQuery).toBe('');
    });

    it('tells a search without result from an empty list', async () => {
        const props = await showList('?search=nothing');
        await expect.element(page.getByText('No producer matches this search.')).toBeVisible();

        props.data = { ...props.data, producers: [] };

        await expect.element(page.getByText('No producer yet.')).toBeVisible();
    });

    it('shows one page of the list, and goes to the next', async () => {
        const many = Array.from({ length: 30 }, (_, i) => producer(`Estate ${100 + i}`));
        await showList('?perPage=25&page=1', many);
        await expect.element(page.getByRole('link')).toHaveLength(25);

        await page.getByRole('button', { name: 'Next' }).click();

        expect(lastQuery()).toBe('?perPage=25&page=2');
        appPage.url = new URL('/producers?perPage=25&page=2', location.href);
        await expect.element(page.getByRole('link')).toHaveLength(5);
    });

    it('shows a list instead of the table on a phone', async () => {
        await page.viewport(390, 844);
        await showList();

        await expect.element(page.getByRole('table')).not.toBeInTheDocument();
        const [alpha, beta] = [
            page.getByRole('listitem').nth(0),
            page.getByRole('listitem').nth(1)
        ];
        await expect
            .element(alpha)
            .toMatchTextContent('1 wine · 5 bottles in the cellar · 2 drunk');
        await expect.element(beta).toMatchTextContent('Loire, France');
        await expect
            .element(beta.getByRole('link', { name: 'Beta' }))
            .toHaveAttribute('href', '/producers/beta');
    });

    it('offers no new producer without a session', async () => {
        appPage.data = { ...appPage.data, authenticated: false };
        await showList();

        await expect.element(page.getByRole('heading', { level: 1 })).toBeVisible();
        await expect
            .element(page.getByRole('button', { name: 'New producer' }))
            .not.toBeInTheDocument();
    });
});
