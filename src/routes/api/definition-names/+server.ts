import type { RequestHandler } from './$types';
import { listDefinitionNames } from '#lib/server/features/catalog/service.js';
import { apiHandler } from '#lib/server/http/handler.js';

// What the wine selector of the bottle form shows, without the rest of each wine.
export const GET: RequestHandler = apiHandler(() => Response.json(listDefinitionNames()));
