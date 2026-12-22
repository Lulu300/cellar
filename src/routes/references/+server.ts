import { json } from '@sveltejs/kit';
import { versionedReferences } from '#lib/server/features/shared/references.js';
import type { RequestHandler } from './$types';

// For the root layout (stores/references.ts), not part of the API: the same public lists as the
// GET routes of the reference tables, in one answer.
export const GET: RequestHandler = () =>
    json(versionedReferences(), { headers: { 'Cache-Control': 'no-store' } });
