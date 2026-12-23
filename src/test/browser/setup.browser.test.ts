import { describe, expect, it } from 'vitest';
import { page } from 'vitest/browser';
import { downloadToDisk } from '#lib/api/client.js';
import { preferences } from '#lib/stores/preferences.svelte.js';
import { answerCamera, camera } from './camera';
import { answerRequests, downloads } from './requests';
import { navigation, page as appPage } from './sveltekit.svelte';

// In this order: the second test finds nothing of the first.
describe('the setup of the component tests', () => {
    it('catches a download, which a link starts', async () => {
        await page.viewport(390, 844);
        preferences.set('storageViewMode', 'grid');
        appPage.data.wishCount = 3;
        navigation.goto.mockRejectedValue(new Error('left by the previous test'));
        answerRequests(new Response('the backup'));

        await downloadToDisk('/api/admin/download-backup', 'cellar.zip');

        expect(downloads).toEqual([{ url: '/api/admin/download-backup', filename: 'cellar.zip' }]);
    });

    it('starts each test afresh', async () => {
        expect([innerWidth, innerHeight]).toEqual([1280, 720]);
        expect(preferences.storageViewMode).toBe('table');
        expect(appPage.data.wishCount).toBe(0);
        expect(downloads).toEqual([]);
        await expect(navigation.goto()).resolves.toBeUndefined();
    });

    it('gives no camera of the machine, only those of answerCamera', async () => {
        const { stream } = camera();
        answerCamera(stream);
        const ask = () => navigator.mediaDevices.getUserMedia({ video: true });

        await expect(ask()).resolves.toBe(stream);
        await expect(ask()).rejects.toMatchObject({ name: 'NotFoundError' });
    });
});
