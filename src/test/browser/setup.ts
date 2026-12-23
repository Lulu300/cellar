import { afterEach, beforeEach, vi } from 'vitest';
import { page } from 'vitest/browser';
import '../../app.css';
import { useLocale } from '../locale';
import { catchCamera, resetCamera } from './camera';
import { removeShown } from './render.svelte';
import { catchRequests, endRequests } from './requests';
import { resetSvelteKit } from './sveltekit.svelte';

vi.mock('$app/state', async () => ({ page: (await import('./sveltekit.svelte')).page }));
vi.mock('$app/navigation', async () => (await import('./sveltekit.svelte')).navigation);
vi.mock('$app/forms', async () => ({ enhance: (await import('./enhance')).enhance }));

// Two thirds of the time of a test that opens a dialog would go to its CSS animations.
const still = document.createElement('style');
still.textContent =
    '*, ::before, ::after { animation-duration: 0s !important; transition-duration: 0s !important; }';
document.head.append(still);

catchRequests();
catchCamera();
const { innerWidth: width, innerHeight: height } = window;

beforeEach(async () => {
    // Back to what each mock does by default, such as `navigation`
    vi.resetAllMocks();
    resetSvelteKit();
    resetCamera();
    // The browser keeps them from one file to the next. The event, as from another tab, has
    // stores/preferences.svelte.ts read its defaults.
    localStorage.clear();
    sessionStorage.clear();
    dispatchEvent(new StorageEvent('storage'));
    // After a test on the width of a phone
    if (innerWidth !== width || innerHeight !== height) await page.viewport(width, height);
    useLocale('en');
});

afterEach(async () => {
    // First, as a component may send a request when it closes
    try {
        await removeShown();
    } finally {
        endRequests();
    }
});
