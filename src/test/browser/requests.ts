import { vi } from 'vitest';
import type { ApiErrorCode } from '#lib/shared/api-error.js';

interface SentRequest {
    method: string;
    /** The path and the query. */
    url: string;
    /** The JSON sent, or the body as it is: a FormData, a File. */
    body: unknown;
}

/** An answer, one that comes later, or a network that is lost before any. */
type Answer = Response | Promise<Response> | 'lost';

let sent: SentRequest[] = [];
let answers: Answer[] = [];
let unexpected: string[] = [];

/** The files that the page made the browser save during the test. None reaches the disk. */
export const downloads: { url: string; filename: string }[] = [];

/** Gives the answers of the next requests, in their order, and returns the requests sent. */
export function answerRequests(...next: Answer[]): SentRequest[] {
    answers.push(...next);
    return sent;
}

const localUrl = (href: string) => href.replace(location.origin, '');

/**
 * Puts the stub in place of `fetch`, and catches the downloads, for the whole file: setup.ts calls
 * it once. A request that a component sends late, between two tests, must not leave either.
 */
export function catchRequests() {
    addEventListener(
        'click',
        (event) => {
            const link = event.target instanceof Element && event.target.closest('a');
            if (!link || !link.hasAttribute('download')) return;
            event.preventDefault();
            downloads.push({ url: localUrl(link.href), filename: link.download });
        },
        { capture: true }
    );

    const realFetch = window.fetch;
    vi.stubGlobal('fetch', async (input: string | URL, init: RequestInit = {}) => {
        const { protocol, pathname, href } = new URL(input, location.href);
        // A file that the page itself holds, or the barcode reader, which is part of the app's code
        if (protocol === 'blob:' || protocol === 'data:' || pathname.endsWith('.wasm')) {
            return realFetch(input, init);
        }

        const request = {
            method: init.method ?? 'GET',
            url: localUrl(href),
            body: typeof init.body === 'string' ? JSON.parse(init.body) : init.body
        };
        sent.push(request);
        const answer = answers.shift();
        if (answer === undefined) unexpected.push(`${request.method} ${request.url}`);
        if (answer === undefined || answer === 'lost') throw new TypeError('Failed to fetch');
        return answer;
    });
}

/**
 * Ends a test, and fails it when it sent a request without an answer, which the app takes for a lost
 * network, or did not send one that it gave an answer to.
 */
export function endRequests() {
    const [requests, unused] = [unexpected, answers.length];
    [sent, answers, unexpected] = [[], [], []];
    downloads.length = 0;
    if (requests.length > 0) {
        throw new Error(
            `No answer for ${requests.join(', ')}. Give one to answerRequests() before this test sends it, or before the previous one did.`
        );
    }
    if (unused > 0)
        throw new Error(`${unused} answer(s) of answerRequests() that nothing asked for.`);
}

const refusal = (code: ApiErrorCode, details?: unknown) => ({
    error: { code, message: 'In English, for the logs', details }
});

/** The API refuses, as apiErrorResponse does. */
export const apiRefusal = (status: number, code: ApiErrorCode, details?: unknown) =>
    Response.json(refusal(code, details), { status });

/** A form action accepts, and returns `data`. */
export const actionSuccess = (data: unknown) =>
    Response.json({ type: 'success', status: 200, data });

/** A form action refuses, with `fail()`. */
export const actionRefusal = (status: number, code: ApiErrorCode, details?: unknown) =>
    Response.json({ type: 'failure', status, data: refusal(code, details) }, { status });
