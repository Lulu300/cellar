import { page } from '$app/state';
import { m } from '#lib/paraglide/messages.js';
import type { ApiErrorBody, ApiErrorCode } from '#lib/shared/api-error.js';
import { MAX_ACCESS_CODE_LENGTH, MIN_ACCESS_CODE_LENGTH } from '#lib/utils/access-code.js';

/** The server did not accept a code or a token. */
class Refusal extends Error {
    constructor(
        /** Undefined when the answer did not come from the API, such as a proxy's page. */
        readonly code: ApiErrorCode | undefined,
        /** The seconds to wait after too many attempts. */
        readonly retryAfter: number
    ) {
        super(code);
    }
}

/**
 * Sends a code or a token. Throws a Refusal, or the error of fetch when no answer came. Not the
 * `request` of api/client.ts: every page loads this file, and would load the text of every API
 * error with it.
 */
async function send(method: 'POST' | 'PUT', body: object): Promise<Response> {
    const response = await fetch('/api/access-code', {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
    });
    if (response.ok) return response;
    const refusal: ApiErrorBody | null = await response.json().catch(() => null);
    throw new Refusal(refusal?.error?.code, Number(response.headers.get('Retry-After')));
}

/** Why the server would refuse a new access code, or nothing. Both are trimmed, as at the login. */
export function newCodeProblem(code: string, confirmation: string): string {
    // The characters as the server counts them: an emoji is one.
    const { length } = [...code];
    if (length < MIN_ACCESS_CODE_LENGTH) {
        return m['auth.access_code_too_short']({ min: MIN_ACCESS_CODE_LENGTH });
    }
    if (length > MAX_ACCESS_CODE_LENGTH) {
        return m['auth.access_code_too_long']({ max: MAX_ACCESS_CODE_LENGTH });
    }
    return code === confirmation ? '' : m['admin.access_code_mismatch']();
}

/**
 * What to show when a code or a token was not accepted: `wrong` when the server found it wrong,
 * `failed` when it said nothing of it.
 */
export function refusalMessage(error: unknown, wrong: string, failed: string): string {
    if (!(error instanceof Refusal)) return failed;
    switch (error.code) {
        case 'wrong_access_code':
        case 'wrong_setup_token':
        case 'invalid_body': // Longer than any code or token
            return wrong;
        case 'too_many_attempts':
            return m['auth.too_many_attempts']({ seconds: error.retryAfter });
        case 'writes_held':
            return m['auth.restore_in_progress']();
        case 'access_code_already_set':
            return m['auth.access_code_already_set']();
        case 'cross_site_request': // Cellar opened at another address than its ORIGIN
            return m['errors.cross_site_request']();
        case 'unauthenticated':
            return m['errors.unauthenticated']();
        default:
            return failed;
    }
}

class Auth {
    // Each page is rendered with the session of its request (the root +layout.server.ts), on the
    // server too, so that the first render shows the right menu and buttons. What the browser
    // learns afterwards, from a login, a logout, a 401 or checkSession(), overrides it until the
    // next full page load: a rerun of the root layout's load does not.
    #isAuthenticated = $state<boolean>();
    #accessCodeSet = $state<boolean>();

    get isAuthenticated(): boolean {
        return this.#isAuthenticated ?? page.data.authenticated;
    }

    /** False until someone chooses the first code. */
    get accessCodeSet(): boolean {
        return this.#accessCodeSet ?? page.data.accessCodeSet;
    }

    markLoggedOut() {
        this.#isAuthenticated = false;
    }

    /** Asks the server whether the session is still valid, for a page that may show a dead one. */
    async checkSession() {
        try {
            const response = await fetch('/api/session');
            if (!response.ok) return;
            const { authenticated }: { authenticated: boolean } = await response.json();
            this.#isAuthenticated = authenticated === true;
        } catch {
            // Unreachable server: the page keeps what it shows.
        }
    }

    /**
     * Logs in, and returns whether the code is right. The server then sets the session cookie.
     * Throws when it did not check the code.
     */
    async authenticate(code: string): Promise<boolean> {
        const { valid }: { valid: boolean } = await (await send('POST', { code })).json();
        this.#isAuthenticated = valid === true;
        return this.#isAuthenticated;
    }

    /**
     * First launch only: sets the code, and logs in. Throws when the server refuses, also because
     * someone else chose a code first: accessCodeSet then says so.
     */
    async setFirstAccessCode(newCode: string, setupToken: string): Promise<void> {
        try {
            await send('POST', { newCode, setupToken });
        } catch (error) {
            if (error instanceof Refusal && error.code === 'access_code_already_set') {
                this.#accessCodeSet = true;
            }
            throw error;
        }
        this.#accessCodeSet = true;
        this.#isAuthenticated = true;
    }

    // Updated first: the page shows the user as logged out even if the request fails.
    async logout() {
        this.markLoggedOut();
        try {
            await fetch('/api/session', { method: 'DELETE' });
        } catch {
            // Nothing to tell: the page already shows the user as logged out.
        }
    }

    /** Throws when the code was not changed. */
    async changeAccessCode(currentCode: string, newCode: string): Promise<void> {
        await send('PUT', { currentCode, newCode });
    }
}

/** Whether this browser is logged in, and whether an access code is set. */
export const auth = new Auth();
