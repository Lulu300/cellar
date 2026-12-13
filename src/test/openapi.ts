import { expect } from 'vitest';
import { openApiDocument, openApiPath } from '#lib/server/openapi.js';

type Schema = { properties: Record<string, Schema>; items: Schema; maxLength?: number };

interface OperationObject {
    responses: Record<number, { content?: Record<string, unknown> }>;
    security: Record<string, string[]>[];
    requestBody?: { content: Record<string, { schema: Schema }> };
}

export const document = openApiDocument();
const paths = document.paths as Record<string, Record<string, OperationObject>>;

export const operationOf = (method: string, routeId: string) =>
    paths[openApiPath(routeId)]?.[method.toLowerCase()];

export function expectOpenApiSuccess(
    method: string,
    routeId: string,
    response: Response,
    status: number
) {
    const key = `${method} ${routeId} ${status}`;
    expect(response.status, key).toBe(status);
    const declared = operationOf(method, routeId)?.responses[response.status];
    expect(declared, `Missing OpenAPI response for ${key}`).toBeDefined();

    const type = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
    if (declared.content) {
        expect(response.body, key).not.toBeNull();
        expect(Object.keys(declared.content), `OpenAPI media type for ${key}`).toContain(type);
    } else {
        expect(response.body, key).toBeNull();
        expect(type, key).toBeUndefined();
    }
}
