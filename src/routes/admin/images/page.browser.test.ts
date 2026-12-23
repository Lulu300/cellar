import { describe, expect, it } from 'vitest';
import { page } from 'vitest/browser';
import type { ComponentProps } from 'svelte';
import { ADMIN_IMAGES } from '#lib/shared/dependencies.js';
import type { ZipImportDTO } from '#lib/shared/dto.js';
import { toasts } from '#lib/stores/toast.svelte.js';
import { chooseFiles } from '../../../test/browser/files';
import { show, toast } from '../../../test/browser/render.svelte';
import { answerRequests, apiRefusal, downloads } from '../../../test/browser/requests';
import { navigation } from '../../../test/browser/sveltekit.svelte';
import ImagesPage from './+page.svelte';

type Image = ComponentProps<typeof ImagesPage>['data']['images'][number];

const button = (name: string) => page.getByRole('button', { name });
const search = page.getByRole('textbox', { name: 'Search by file or wine name…' });
const progress = page.getByRole('status');
const NETWORK_LOST = 'The server could not be reached.';

const image = (id: string, wine?: string) =>
    ({
        id,
        filename: `${id}.jpg`,
        url: `/uploads/wines/${id}.jpg`,
        size: 2048,
        lastModified: '2026-12-01T10:00:00.000Z',
        wines: wine ? [{ id: wine, name: wine, producer: null }] : [],
        producers: [],
        wishes: []
    }) as unknown as Image;

const three = [image('label', 'Clos du Test'), image('cork', 'Clos du Bois'), image('estate')];

async function showPage(images = three) {
    const data = { images } as ComponentProps<typeof ImagesPage>['data'];
    await show(ImagesPage, { data, params: {}, form: null } as ComponentProps<typeof ImagesPage>);
}

/** The controls that wait while an operation runs. */
async function expectWaiting(waiting: boolean) {
    for (const name of [
        'Upload images',
        'Export ZIP',
        'Import images from ZIP',
        'Remove GPS positions',
        'Refresh'
    ]) {
        const control = expect.element(button(name));
        await (waiting ? control.toBeDisabled() : control.toBeEnabled());
    }
}

const file = (name: string, type: string) => new File([name], name, { type });
const [first, second] = [file('first.png', 'image/png'), file('second.png', 'image/png')];

const uploadAnswer = (saved: number, failed = 0) =>
    Response.json({ successful: Array(saved).fill({}), failed: Array(failed).fill({}) });

describe('the export of the images', () => {
    it('downloads the images in view, or only those selected', async () => {
        await showPage();
        const named = { 'Content-Disposition': 'attachment; filename="cellar-images.zip"' };
        const exported = Promise.withResolvers<Response>();
        const sent = answerRequests(exported.promise, new Response('zip', { headers: named }));

        await search.fill('clos');
        await button('Export ZIP').click();
        await expectWaiting(true);
        exported.resolve(new Response('zip'));
        await expect
            .element(toast(/Exported 2 images as all-wine-images-\d{4}-\d\d-\d\d\.zip/))
            .toBeVisible();
        await expectWaiting(false);
        await page.getByRole('checkbox', { name: 'cork.jpg' }).click();
        await expect.element(page.getByText('1 selected')).toBeVisible();
        await button('Export selected').click();

        await expect.element(toast('Exported 1 image as cellar-images.zip')).toBeVisible();
        expect(downloads.map(({ filename }) => filename)).toEqual([
            expect.stringMatching(/^all-wine-images-\d{4}-\d\d-\d\d\.zip$/),
            'cellar-images.zip'
        ]);
        const request = { method: 'POST', url: '/api/admin/download-images' };
        expect(sent).toEqual([
            { ...request, body: { imageIds: ['label', 'cork'] } },
            { ...request, body: { imageIds: ['cork'] } }
        ]);
    });

    it('says why it failed, and keeps the selection to try again', async () => {
        await showPage();
        answerRequests(apiRefusal(500, 'internal_error'), 'lost');

        await button('Select all').click();
        await button('Export selected').click();
        await expect.element(toast(/Failed to export images: Something went wrong/)).toBeVisible();
        await expect.element(page.getByText('3 selected')).toBeVisible();
        await button('Export selected').click();

        await expect.element(toast(`Failed to export images: ${NETWORK_LOST}`)).toBeVisible();
        await expect.element(button('Export selected')).toBeEnabled();
        expect(downloads).toEqual([]);
    });
});

describe('the upload of images', () => {
    it('sends the images chosen, says how many files it skipped, and reloads the page', async () => {
        await showPage();
        const answer = Promise.withResolvers<Response>();
        const sent = answerRequests(answer.promise);

        await chooseFiles(button('Upload images'), first, file('notes.txt', 'text/plain'), second);
        await expect.element(toast('1 file is not an image and will be skipped')).toBeVisible();
        await expect.element(progress).toHaveTextContent('Processing images (0/2)');
        await expectWaiting(true);
        answer.resolve(uploadAnswer(1, 1));

        await expect.element(toast('1 image uploaded')).toBeVisible();
        await expect.element(toast('1 image could not be uploaded')).toBeVisible();
        await expect.element(progress).not.toBeInTheDocument();
        await expectWaiting(false);
        expect(navigation.invalidate).toHaveBeenCalledExactlyOnceWith(ADMIN_IMAGES);
        expect(sent).toMatchObject([{ method: 'POST', url: '/api/admin/upload-image' }]);
        const images = (sent[0].body as FormData).getAll('images') as File[];
        expect(images.map(({ name }) => name)).toEqual(['first.png', 'second.png']);
    });

    it('sends nothing when no file is an image', async () => {
        await showPage();

        await chooseFiles(button('Upload images'), file('notes.txt', 'text/plain'));

        await expect.element(toast('1 file is not an image and will be skipped')).toBeVisible();
        await expectWaiting(false);
        expect(navigation.invalidate).not.toHaveBeenCalled();
    });

    it('tells how many were saved when the network is lost, and still reloads the page', async () => {
        await showPage();
        navigation.invalidate.mockRejectedValueOnce(new Error('offline'));
        // Two requests: the first one takes 20 files
        answerRequests(uploadAnswer(20), 'lost', uploadAnswer(1));

        await chooseFiles(button('Upload images'), ...Array(21).fill(first));

        await expect
            .element(toast(`Upload stopped. ${NETWORK_LOST}`))
            .toMatchTextContent('Saved images confirmed by the server (20/21).');
        await expect.element(toast('Failed to load existing images')).toBeVisible();
        await expectWaiting(false);
        await chooseFiles(button('Upload images'), first);
        await expect.element(toast('1 image uploaded')).toBeVisible();
    });
});

describe('the import of a zip of images', () => {
    const choose = async (zip: File) => {
        await button('Import images from ZIP').click();
        await chooseFiles(button('Choose ZIP file'), zip);
    };

    it('sends the zip chosen, shows what became of its files, and reloads the page', async () => {
        await showPage();
        const answer = Promise.withResolvers<Response>();
        const sent = answerRequests(answer.promise);

        // The type that Windows gives a zip
        await choose(file('Photos.ZIP', 'application/x-zip-compressed'));
        await expectWaiting(true);
        answer.resolve(
            Response.json({
                totalProcessed: 2,
                successful: 1,
                skipped: 1,
                errors: 0,
                summary: [
                    {
                        filename: 'label.jpg',
                        status: 'success',
                        reason: 'image_imported_successfully'
                    },
                    {
                        filename: 'beach.jpg',
                        status: 'skipped',
                        reason: 'filename_not_found_in_database'
                    }
                ]
            } satisfies Partial<ZipImportDTO>)
        );

        const results = page.getByRole('dialog', { name: 'Image import results' });
        await expect
            .element(results)
            .toMatchTextContent(
                /label\.jpg.*Image imported successfully.*beach\.jpg.*Filename not found/
            );
        expect(navigation.invalidate).toHaveBeenCalledExactlyOnceWith(ADMIN_IMAGES);
        expect(sent).toMatchObject([{ method: 'POST', url: '/api/admin/import-images-zip' }]);
        const body = sent[0].body as Blob;
        expect([body.type, await body.text()]).toEqual(['application/zip', 'Photos.ZIP']);
    });

    it('says why it failed, and lets the user choose a zip again', async () => {
        await showPage();
        answerRequests(apiRefusal(400, 'invalid_backup', { kind: 'unreadable_zip' }), 'lost');

        await choose(file('photos.zip', 'application/zip'));
        await expect.element(toast(/Image import failed: This file is not/)).toBeVisible();
        await expectWaiting(false);
        await choose(file('photos.zip', 'application/zip'));

        await expect.element(toast(`Image import failed: ${NETWORK_LOST}`)).toBeVisible();
        await expectWaiting(false);
        expect(navigation.invalidate).not.toHaveBeenCalled();
    });

    it('does not send a file that is not a zip', async () => {
        await showPage();

        await choose(first);

        await expect.element(toast('Please select a ZIP file')).toBeVisible();
        await expectWaiting(false);
    });
});

describe('the cleaning of the images', () => {
    const clean = async () => {
        await button('Remove GPS positions').click();
        await button('Clean all photos').click();
    };
    const damaged = (filename: string) => ({ filename, reason: 'damaged' });
    const cleaned = (count: number, next: string | null, left: object[] = []) =>
        Response.json({
            cleaned: count,
            left,
            processed: next ? 2 : 3,
            total: 3,
            next
        });

    it('follows it to the end, names the first images left for each reason, and reloads their sizes', async () => {
        await showPage();
        const last = Promise.withResolvers<Response>();
        const sent = answerRequests(
            cleaned(2, 'cork.jpg', [damaged('a.jpg'), damaged('b.jpg')]),
            last.promise
        );

        await clean();
        await expect.element(progress).toHaveTextContent('Processing images (2/3)');
        await expectWaiting(true);
        last.resolve(
            cleaned(1, null, [
                { filename: 'big.jpg', reason: 'too_large' },
                damaged('c.jpg'),
                damaged('d.jpg')
            ])
        );

        await expect.element(toast('3 photos cleaned')).toBeVisible();
        await expect
            .element(toast('4 photos could not be cleaned (damaged file): a.jpg, b.jpg, c.jpg, …'))
            .toBeVisible();
        await expect
            .element(toast('1 photo could not be cleaned (over 20 MB): big.jpg'))
            .toBeVisible();
        await expect.element(progress).not.toBeInTheDocument();
        await expectWaiting(false);
        expect(navigation.invalidate).toHaveBeenCalledExactlyOnceWith(ADMIN_IMAGES);
        expect(sent).toEqual([
            { method: 'POST', url: '/api/admin/clean-images', body: {} },
            { method: 'POST', url: '/api/admin/clean-images', body: { after: 'cork.jpg' } }
        ]);
    });

    it('says that it stopped when the network is lost, and can start again', async () => {
        await showPage();
        navigation.invalidate.mockRejectedValueOnce(new Error('offline'));
        answerRequests(cleaned(2, 'cork.jpg'), 'lost', cleaned(0, null));

        await clean();
        await expect.element(toast(`Cleaning stopped. ${NETWORK_LOST}`)).toBeVisible();
        await expect.element(toast('Failed to load existing images')).toBeVisible();
        await expectWaiting(false);
        // The toasts cover the button
        for (const { id } of toasts.items) toasts.remove(id);
        await clean();

        await expect.element(toast('No photo to clean')).toBeVisible();
        expect(navigation.invalidate).toHaveBeenCalledTimes(2);
    });
});

describe('the images of the page', () => {
    it('names the wines that use each image, or says that none does', async () => {
        await showPage();
        const items = page.getByRole('listitem');

        await expect.element(items.nth(0)).toMatchTextContent('Clos du Test');
        await expect.element(items.nth(2)).toMatchTextContent('Used by no wine or wish');
    });

    it('renames the image whose button is clicked', async () => {
        await showPage();

        await page.getByRole('listitem').nth(1).getByRole('button', { name: 'Rename' }).click();

        await expect
            .element(page.getByRole('textbox', { name: 'New name' }))
            .toHaveValue('cork.jpg');
    });

    it('deletes one image, or those selected in view', async () => {
        const images = ['a', 'b', 'c', 'd', 'e', 'f'].map((id) => image(id, 'Clos'));
        await showPage([image('estate'), ...images]);
        const sent = answerRequests(
            Response.json({ success: true }),
            Response.json({ success: true })
        );
        const dialog = page.getByRole('dialog');

        await page
            .getByRole('listitem')
            .filter({ hasText: 'estate.jpg' })
            .getByRole('button', { name: 'Delete image' })
            .click();
        await expect.element(dialog).toMatchTextContent('estate.jpg');
        await dialog.getByRole('button', { name: 'Delete image' }).click();
        await expect.element(dialog).not.toBeInTheDocument();
        await search.fill('clos');
        await button('Select all').click();
        await expect.element(button('Select none')).toBeVisible();
        await button('Delete selected').click();
        await expect.element(dialog).toMatchTextContent(/a\.jpg.*c\.jpg.*… and 3 more/);
        await dialog.getByRole('button', { name: 'Delete images' }).click();

        await expect.element(toast('6 images deleted')).toBeVisible();
        expect(sent.map(({ body }) => body)).toEqual([
            { imageIds: ['estate'], force: false },
            { imageIds: ['a', 'b', 'c', 'd', 'e', 'f'], force: false }
        ]);
    });

    it('reloads them, and keeps the other operations waiting meanwhile', async () => {
        await showPage();
        const reloaded = Promise.withResolvers<void>();
        navigation.invalidate.mockReturnValueOnce(reloaded.promise);

        await button('Refresh').click();
        await expectWaiting(true);
        reloaded.resolve();

        await expectWaiting(false);
        expect(navigation.invalidate).toHaveBeenCalledExactlyOnceWith(ADMIN_IMAGES);
    });

    it('says when the search finds none, and has nothing to select or export', async () => {
        await showPage();

        await search.fill('nothing');
        await expect.element(page.getByText('No images match your search criteria.')).toBeVisible();
        for (const name of ['Select all', 'Export ZIP']) {
            await expect.element(button(name)).toBeDisabled();
        }
    });

    it('offers nothing to clean or export without images', async () => {
        await showPage([]);

        await expect
            .element(page.getByText('Upload images when creating or editing a wine.'))
            .toBeVisible();
        for (const name of ['Select all', 'Export ZIP', 'Remove GPS positions']) {
            await expect.element(button(name)).toBeDisabled();
        }
    });
});
