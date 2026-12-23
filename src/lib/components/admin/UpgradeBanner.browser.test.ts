import { describe, expect, it } from 'vitest';
import { page } from 'vitest/browser';
import { show, toast } from '../../../test/browser/render.svelte';
import { answerRequests, apiRefusal } from '../../../test/browser/requests';
import { useLocale } from '../../../test/locale';
import UpgradeBanner from './UpgradeBanner.svelte';

const compose = {
    version: '1.2.0',
    index: 0,
    text: 'Run `docker compose pull`, **then** read [the notes](https://example.org/notes).',
    mayBeDone: false,
    done: false
};
const folder = {
    version: '1.3.0',
    index: 1,
    text: 'Move the <b>old</b> folder.',
    mayBeDone: true,
    done: false
};

const composeStep = page.getByRole('checkbox', { name: /docker compose pull/ });
const folderStep = page.getByRole('checkbox', { name: /Move the/ });
const allDone = page.getByText('All done: these steps will not show again.');
const saved = () => Response.json({ ...compose, done: true });

const showBanner = (actions = [compose, folder]) =>
    show(UpgradeBanner, { actions, prerequisite: null });

describe('UpgradeBanner', () => {
    it('saves each step ticked, and says when all are done', async () => {
        await showBanner();
        const sent = answerRequests(saved(), saved());

        await composeStep.click();
        await expect.element(composeStep).toBeChecked();
        await expect.element(allDone).not.toBeInTheDocument();
        await folderStep.click();

        await expect.element(allDone).toBeVisible();
        const request = { method: 'PUT', url: '/api/admin/upgrade-actions' };
        expect(sent).toEqual([
            { ...request, body: { version: '1.2.0', index: 0, done: true } },
            { ...request, body: { version: '1.3.0', index: 1, done: true } }
        ]);
    });

    it('keeps a ticked step that the server no longer lists, so that a wrong tick can be undone', async () => {
        const props = await showBanner();
        const sent = answerRequests(saved(), saved());

        await composeStep.click();
        props.actions = [folder];
        await expect.element(composeStep).toBeChecked();
        await composeStep.click();

        await expect.element(composeStep).not.toBeChecked();
        expect(sent.map(({ body }) => body)).toMatchObject([
            { version: '1.2.0', done: true },
            { version: '1.2.0', done: false }
        ]);
    });

    it.each([
        ['refuses it', apiRefusal(500, 'internal_error')],
        ['cannot be reached', 'lost' as const]
    ])('unticks a step when the server %s, for another try', async (_, answer) => {
        await showBanner([compose]);
        answerRequests(answer, saved());

        await composeStep.click();
        await expect.element(toast('The step could not be saved. Try again.')).toBeVisible();
        await expect.element(composeStep).not.toBeChecked();
        await expect.element(allDone).not.toBeInTheDocument();
        await composeStep.click();

        await expect.element(allDone).toBeVisible();
    });

    it('shows the code and the links of a step, and its HTML as text', async () => {
        await showBanner();

        await expect
            .element(composeStep)
            .toHaveAccessibleName('1.2.0 Run docker compose pull, then read the notes.');
        await expect
            .element(page.getByRole('link', { name: 'the notes' }))
            .toHaveAttribute('href', 'https://example.org/notes');
        await expect
            .element(folderStep)
            .toHaveAccessibleName('1.3.0 may already be done Move the <b>old</b> folder.');
        await expect.element(page.getByText(/tick those you already took/)).toBeVisible();
    });

    it('tells a French reader that the steps are in English', async () => {
        useLocale('fr');
        await showBanner([compose]);

        await expect.element(page.getByText(/rédigées en anglais/)).toBeVisible();
    });

    it.each([
        ['origin' as const, /Set ORIGIN to the address/],
        ['server-js' as const, /Start Cellar with node server\.js/]
    ])('warns of the configuration that is missing (%s)', async (prerequisite, advice) => {
        await show(UpgradeBanner, { actions: [], prerequisite });

        await expect.element(page.getByRole('alert')).toMatchTextContent(advice);
        await expect.element(page.getByText('Upgrade actions')).not.toBeInTheDocument();
    });

    it.each([
        ['neither is saved', 'refused', 'refused', false],
        ['only the tick is saved', 'saved', 'refused', true],
        ['only the untick is saved', 'refused', 'saved', false],
        ['both are saved', 'saved', 'saved', false]
    ])(
        'shows what the server has of a step ticked then unticked at once, when %s',
        async (_, tick, untick, ticked) => {
            await showBanner([compose]);
            const first = Promise.withResolvers<Response>();
            const second = Promise.withResolvers<Response>();
            const sent = answerRequests(first.promise, second.promise);
            const answer = (outcome: string) =>
                outcome === 'saved' ? saved() : apiRefusal(500, 'internal_error');

            await composeStep.click();
            await composeStep.click();
            await expect.element(composeStep).not.toBeChecked();
            // The server takes the untick once it has settled the tick, never before.
            expect(sent).toMatchObject([{ body: { done: true } }]);
            first.resolve(answer(tick));
            await expect.poll(() => sent).toHaveLength(2);
            await expect.element(composeStep).not.toBeChecked();
            second.resolve(answer(untick));

            const failures = [tick, untick].filter((outcome) => outcome === 'refused').length;
            await expect.element(toast(/could not be saved/)).toHaveLength(failures);
            await expect.poll(() => composeStep.element().ariaChecked).toBe(String(ticked));
            expect(sent[1]).toMatchObject({ body: { done: false } });
        }
    );
});
