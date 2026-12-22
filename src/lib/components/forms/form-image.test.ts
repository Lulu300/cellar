import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { toasts } from '#lib/stores/toast.svelte.js';
import { FormImage } from './form-image.svelte.js';

const file = new File(['label'], 'label.jpg', { type: 'image/jpeg' });
/** The requests sent, such as `POST /api/upload/image`. */
let requests: string[];
/** The status that the server answers an upload with. */
let uploadStatus: number;

beforeEach(() => {
    requests = [];
    uploadStatus = 201;
    vi.stubGlobal('fetch', async (url: string, { method, body }: RequestInit) => {
        if (method === 'DELETE') {
            requests.push(`DELETE ${JSON.parse(body as string).imageIds}`);
            return new Response(null, { status: 204 });
        }
        requests.push(`${method} ${url}`);
        return uploadStatus === 201
            ? Response.json({ imageId: 'new', url: '/uploads/wines/new.jpg' }, { status: 201 })
            : Response.json(
                  { error: { code: 'body_too_large', message: 'Too large' } },
                  { status: uploadStatus }
              );
    });
});

afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

describe('FormImage', () => {
    it('starts from the image of the form, shown only when there is one', () => {
        expect(new FormImage('old', '/old.jpg')).toMatchObject({
            id: 'old',
            previewUrl: '/old.jpg',
            file: null
        });
        expect(new FormImage(null, '/old.jpg')).toMatchObject({ id: '', previewUrl: '' });
        expect(new FormImage('old', undefined)).toMatchObject({ id: 'old', previewUrl: '' });
    });

    it('sends nothing without a new file', async () => {
        const image = new FormImage('old', '/old.jpg');
        const form = new FormData();

        expect(await image.upload(form)).toBe(true);

        expect(form.has('imageId')).toBe(false);
        expect(requests).toEqual([]);
    });

    it('uploads the new file once, even when the server then refuses the save', async () => {
        const image = new FormImage('old', '/old.jpg');
        image.file = file;
        const form = new FormData();

        expect(await image.upload(form)).toBe(true);

        expect(form.get('imageId')).toBe('new');
        expect(image).toMatchObject({
            id: 'new',
            previewUrl: '/uploads/wines/new.jpg',
            file: null
        });
        // The next save sends the image that the form now holds.
        await image.endSave();
        expect(await image.upload(new FormData())).toBe(true);
        image.saved('new');
        await image.endSave();
        await image.close();
        expect(requests).toEqual(['POST /api/upload/image']);
    });

    it('says why the server refused the file, and keeps it for the next save', async () => {
        const toast = vi.spyOn(toasts, 'add').mockImplementation(() => '');
        uploadStatus = 413;
        const image = new FormImage('', undefined);
        image.file = file;
        const form = new FormData();

        expect(await image.upload(form)).toBe(false);

        expect(toast).toHaveBeenCalledExactlyOnceWith(expect.any(String), 'error', 5000);
        expect(form.has('imageId')).toBe(false);
        expect(image).toMatchObject({ id: '', file: { name: 'label.jpg' } });
        uploadStatus = 201;
        expect(await image.upload(form)).toBe(true);
        expect(form.get('imageId')).toBe('new');
    });

    it('deletes, once the form closes and its save has ended, an image that was not saved', async () => {
        const image = new FormImage('', undefined);
        image.file = file;
        await image.upload(new FormData());

        await image.close();
        expect(requests).toEqual(['POST /api/upload/image']);
        await image.endSave();

        expect(requests).toEqual(['POST /api/upload/image', 'DELETE new']);
    });
});
