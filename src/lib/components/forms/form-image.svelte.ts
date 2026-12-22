import { errorMessage } from '#lib/api/client.js';
import type { UploadedImageDTO } from '#lib/shared/dto.js';
import { toasts } from '#lib/stores/toast.svelte.js';
import { ImageUploads } from './image-uploads.js';

/**
 * The image of a form, which ImagePicker chooses: one already stored, by its id, or a new file,
 * uploaded when the form saves.
 */
export class FormImage {
    id = $state('');
    file = $state<File | null>(null);
    previewUrl = $state('');
    readonly #uploads = new ImageUploads();

    /** The image `id` that the form starts from, if any, shown from `url`. */
    constructor(id: string | null | undefined, url: string | undefined) {
        this.id = id ?? '';
        this.previewUrl = (id && url) || '';
    }

    /**
     * Uploads the new file, whose id the form then sends; false once the server refused it. For
     * the `beforeSend` of FormAction, whose `onSettled` then calls `endSave`, sent or not.
     */
    upload = async (form: FormData): Promise<boolean> => {
        this.#uploads.startSave();
        if (!this.file) return true;
        let uploaded: UploadedImageDTO;
        try {
            uploaded = await this.#uploads.upload(this.file);
        } catch (error) {
            toasts.add(errorMessage(error), 'error', 5000);
            return false;
        }
        // Stored now: a save that the server refuses sends it again without another upload.
        this.id = uploaded.imageId;
        this.previewUrl = uploaded.url;
        this.file = null;
        form.set('imageId', uploaded.imageId);
        return true;
    };

    /** The form was saved with the image `imageId`. */
    saved(imageId: string | null) {
        this.#uploads.saved(imageId);
    }

    /** The save has ended, saved or not. */
    endSave() {
        return this.#uploads.endSave();
    }

    /** The form closes: the images uploaded for saves that the server refused are deleted. */
    close() {
        return this.#uploads.close();
    }
}
