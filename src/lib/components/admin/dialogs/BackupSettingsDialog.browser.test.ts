import { describe, expect, it } from 'vitest';
import { page } from 'vitest/browser';
import { ADMIN_BACKUPS } from '#lib/shared/dependencies.js';
import { show, toast } from '../../../../test/browser/render.svelte';
import { answerRequests, apiRefusal } from '../../../../test/browser/requests';
import { navigation } from '../../../../test/browser/sveltekit.svelte';
import BackupSettingsDialog from './BackupSettingsDialog.svelte';

const dialog = page.getByRole('dialog', { name: 'Automatic backup settings' });
const enabled = dialog.getByRole('checkbox', { name: 'Enable automatic backups' });
const interval = dialog.getByRole('spinbutton', { name: 'Backup interval (hours)' });
const mode = dialog.getByRole('combobox', { name: 'Backup mode' });
const save = dialog.getByRole('button', { name: 'Save' });

const saved = {
    autoBackupEnabled: false,
    autoBackupInterval: 24,
    autoBackupKeepCount: 7,
    lastAutoBackup: '',
    autoBackupMode: 'internal' as const,
    autoExportIncludeImages: false,
    hasBackupToken: false
};

const showDialog = (settings = {}) =>
    show(BackupSettingsDialog, { open: true, settings: { ...saved, ...settings } });

describe('BackupSettingsDialog', () => {
    it('saves what was changed, once automatic backups are enabled', async () => {
        const props = await showDialog();
        const sent = answerRequests(Response.json(saved));

        await expect.element(interval).toBeDisabled();
        await enabled.click();
        await interval.fill('48');
        await dialog.getByRole('spinbutton', { name: 'Number of backups to keep' }).fill('3');
        await dialog.getByRole('checkbox', { name: /^Include images/ }).click();
        await mode.click();
        await page.getByRole('option', { name: 'External cron job' }).click();
        await save.click();

        await expect.element(toast('Backup settings saved successfully')).toBeVisible();
        await expect.element(dialog).not.toBeInTheDocument();
        expect(props.open).toBe(false);
        expect(sent).toEqual([
            {
                method: 'PUT',
                url: '/api/admin/backup-settings',
                body: {
                    autoBackupEnabled: true,
                    autoBackupInterval: 48,
                    autoBackupKeepCount: 3,
                    autoBackupMode: 'cron',
                    autoExportIncludeImages: true
                }
            }
        ]);
        expect(navigation.invalidate).toHaveBeenCalledWith(ADMIN_BACKUPS);
    });

    it('keeps what was typed when it is not saved, and can be saved again', async () => {
        await showDialog({ autoBackupEnabled: true });
        const answer = Promise.withResolvers<Response>();
        answerRequests('lost', answer.promise);

        await interval.fill('500');
        await save.click();
        await expect
            .element(dialog.getByRole('alert'))
            .toMatchTextContent('The server could not be reached');
        await save.click();
        await expect.element(save).toBeDisabled();
        await expect.element(dialog.getByRole('alert')).not.toBeInTheDocument();
        answer.resolve(
            apiRefusal(422, 'invalid_body', [{ path: 'autoBackupInterval', message: 'Too big' }])
        );

        await expect
            .element(dialog.getByRole('alert'))
            .toMatchTextContent('Some values are invalid.');
        await expect.element(interval).toHaveValue(500);
        await expect.element(save).toBeEnabled();
        expect(navigation.invalidate).not.toHaveBeenCalled();
    });

    it('makes the token of the cron job, and shows it in the command to copy', async () => {
        await showDialog({ autoBackupEnabled: true, autoBackupMode: 'cron' });
        const answer = Promise.withResolvers<Response>();
        const sent = answerRequests('lost', answer.promise);
        const generate = dialog.getByRole('button', { name: 'Generate token' });

        await expect.element(dialog).toMatchTextContent('No token yet');
        await generate.click();
        await expect
            .element(dialog.getByRole('alert'))
            .toMatchTextContent('The token could not be generated.');
        await generate.click();
        await expect.element(generate).toBeDisabled();
        answer.resolve(Response.json({ token: 'made-up-token' }));

        await expect
            .element(dialog)
            .toMatchTextContent(
                `curl -fsS -X POST -H 'Authorization: Bearer made-up-token' -H 'Content-Type: application/json' ${location.origin}/api/admin/auto-backup`
            );
        await expect.element(dialog.getByRole('alert')).not.toBeInTheDocument();
        await expect
            .element(dialog.getByRole('button', { name: 'Generate a new token' }))
            .toBeEnabled();
        const request = { method: 'POST', url: '/api/admin/backup-token', body: undefined };
        expect(sent).toEqual([request, request]);
    });

    it('warns that a new token replaces the one that the cron job has', async () => {
        await showDialog({
            autoBackupEnabled: true,
            autoBackupMode: 'cron',
            hasBackupToken: true
        });

        await expect
            .element(dialog)
            .toMatchTextContent('The cron job has a token. Generating a new one replaces it');
    });

    it('still knows of the token once closed and opened again', async () => {
        const props = await showDialog({ autoBackupEnabled: true, autoBackupMode: 'cron' });
        answerRequests(Response.json({ token: 'made-up-token' }));
        // As the page does when its data is reloaded
        navigation.invalidate.mockImplementation(async () => {
            props.settings = { ...props.settings, hasBackupToken: true };
        });

        await interval.fill('48');
        await dialog.getByRole('button', { name: 'Generate token' }).click();
        await expect.poll(() => navigation.invalidate).toHaveBeenCalledWith(ADMIN_BACKUPS);
        await expect.element(dialog).toMatchTextContent('made-up-token');
        await expect.element(interval).toHaveValue(48);
        await dialog.getByRole('button', { name: 'Cancel' }).click();
        await expect.element(dialog).not.toBeInTheDocument();
        props.open = true;

        await expect
            .element(dialog.getByRole('button', { name: 'Generate a new token' }))
            .toBeVisible();
        await expect.element(dialog).not.toMatchTextContent('made-up-token');
    });

    it('shows the settings just saved when they arrive while it is open', async () => {
        const props = await showDialog({ autoBackupEnabled: true });
        await expect.element(interval).toHaveValue(24);

        props.settings = { ...props.settings, autoBackupInterval: 48 };

        await expect.element(interval).toHaveValue(48);
    });

    it.each([
        [
            'refusal',
            apiRefusal(500, 'internal_error'),
            /^\s*Automatic backup settings: Something went wrong/
        ],
        ['success', Response.json(saved), 'Backup settings saved successfully']
    ])(
        'tells a %s that comes once closed, and leaves the dialog opened since',
        async (_, late, told) => {
            const props = await showDialog({ autoBackupEnabled: true });
            // As the page does, once it has read the settings again
            navigation.invalidate.mockImplementation(async () => {
                props.settings = { ...props.settings, autoBackupInterval: 48 };
            });
            const answer = Promise.withResolvers<Response>();
            answerRequests(answer.promise);

            await interval.fill('48');
            await save.click();
            await dialog.getByRole('button', { name: 'Cancel' }).click();
            await expect.element(dialog).not.toBeInTheDocument();
            props.open = true;
            await interval.fill('72');
            answer.resolve(late);

            await expect.element(toast(told)).toBeVisible();
            await expect.element(save).toBeEnabled();
            await expect.element(interval).toHaveValue(72);
            expect(props.open).toBe(true);
            await expect.element(dialog.getByRole('alert')).not.toBeInTheDocument();
        }
    );

    it.each([
        ['made', Response.json({ token: 'made-up-token' }), /Generate a new one/],
        [
            'refused',
            apiRefusal(500, 'internal_error'),
            'Automatic backup settings: The token could not be generated.'
        ]
    ])('says what became of a token %s once closed', async (_, late, told) => {
        const props = await showDialog({ autoBackupEnabled: true, autoBackupMode: 'cron' });
        const answer = Promise.withResolvers<Response>();
        answerRequests(answer.promise);

        await dialog.getByRole('button', { name: 'Generate token' }).click();
        await dialog.getByRole('button', { name: 'Cancel' }).click();
        await expect.element(dialog).not.toBeInTheDocument();
        props.open = true;
        await expect.element(dialog).toBeVisible();
        answer.resolve(late);

        await expect.element(toast(told)).toBeVisible();
        await expect.element(dialog.getByRole('button', { name: 'Generate token' })).toBeEnabled();
        await expect.element(dialog).not.toMatchTextContent('made-up-token');
        await expect.element(dialog.getByRole('alert')).not.toBeInTheDocument();
    });
});
