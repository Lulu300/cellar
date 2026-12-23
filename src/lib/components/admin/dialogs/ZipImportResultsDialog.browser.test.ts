import { describe, expect, it } from 'vitest';
import { page } from 'vitest/browser';
import type { ZipImportDTO } from '#lib/shared/dto.js';
import { show } from '../../../../test/browser/render.svelte';
import ZipImportResultsDialog from './ZipImportResultsDialog.svelte';

const dialog = page.getByRole('dialog', { name: 'Image import results' });

const REASONS = {
    success: 'image_imported_successfully',
    skipped: 'filename_not_found_in_database',
    error: 'not_an_image'
};

/** Shows the report of files that had each of these outcomes. */
const showReport = (...details: (keyof typeof REASONS | ZipImportDTO['summary'][number])[]) => {
    const summary = details.map((detail, index) =>
        typeof detail === 'string'
            ? { filename: `${index}.jpg`, status: detail, reason: REASONS[detail] }
            : detail
    );
    const count = (status: string) => summary.filter((file) => file.status === status).length;
    return show(ZipImportResultsDialog, {
        open: true,
        zipImportResults: {
            success: true,
            message: '',
            successful: count('success'),
            skipped: count('skipped'),
            errors: count('error'),
            summary,
            totalProcessed: summary.length
        }
    });
};

describe('ZipImportResultsDialog', () => {
    it('tells what became of each file, then forgets the report', async () => {
        const props = await showReport(
            'success',
            'skipped',
            'error',
            { filename: '..', status: 'error', reason: 'invalid_filename' },
            { filename: '0.jpg', status: 'error', reason: 'duplicate_filename' },
            // The message of an unexpected error, which stays in the log of the server
            { filename: 'locked.jpg', status: 'error', reason: 'EACCES: permission denied' }
        );

        await expect.element(dialog).toMatchTextContent('1 Imported');
        await expect.element(dialog).toMatchTextContent('1 Skipped');
        await expect.element(dialog).toMatchTextContent('4 Errors');
        await expect.element(dialog).toMatchTextContent('(6 files processed)');
        for (const line of [
            '0.jpg Success Image imported successfully',
            '1.jpg Skipped Filename not found in database',
            '2.jpg Error Not a JPEG, PNG, WebP or GIF image',
            '.. Error This file name cannot be used for an image',
            '0.jpg Error A file of the same name was already copied from this ZIP',
            'locked.jpg Error The image could not be copied'
        ]) {
            await expect.element(dialog).toMatchTextContent(line);
        }
        await dialog.getByRole('button', { name: 'Close' }).first().click();

        await expect.element(dialog).not.toBeInTheDocument();
        expect(props).toMatchObject({ open: false, zipImportResults: null });
    });

    it.each([
        ['all images imported', ['success', 'success'], 'All images imported successfully!'],
        ['no image known', ['skipped', 'skipped'], /All images were skipped because/],
        ['only errors', ['error'], 'Import failed.'],
        ['some images imported', ['success', 'error'], 'Import completed with mixed results.']
    ] as const)('sums up %s', async (_outcome, statuses, message) => {
        await showReport(...statuses);

        await expect.element(dialog).toMatchTextContent(message);
    });

    it.fails('BUG-31: does not say that every image was skipped when one failed', async () => {
        await showReport('skipped', 'error');

        await expect
            .element(dialog, { timeout: 500 })
            .not.toMatchTextContent('All images were skipped');
    });
});
