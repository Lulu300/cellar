/** Weak ETag derived from a file's byte size and modification time. */
export function fileEtag(size: number, mtimeMs: number): string {
    return `W/"${size.toString(16)}-${Math.trunc(mtimeMs).toString(16)}"`;
}

/** Whether an `If-None-Match` header value matches `etag` using weak comparison (RFC 9110 §8.8.3.2). */
function etagMatches(header: string, etag: string): boolean {
    const trimmed = header.trim();
    if (trimmed === '*') return true;
    const target = etag.replace(/^W\//, '');
    return trimmed.split(',').some((tag) => tag.trim().replace(/^W\//, '') === target);
}

/**
 * Whether a GET/HEAD request's conditional headers (`If-None-Match`, or `If-Modified-Since` when
 * `If-None-Match` is absent) indicate the client's cached copy is still current.
 */
export function isNotModified(headers: Headers, etag: string, lastModified?: Date): boolean {
    const ifNoneMatch = headers.get('if-none-match');
    if (ifNoneMatch !== null) return etagMatches(ifNoneMatch, etag);
    if (!lastModified) return false;
    const ifModifiedSince = headers.get('if-modified-since');
    if (!ifModifiedSince) return false;
    const since = Date.parse(ifModifiedSince);
    if (Number.isNaN(since)) return false;
    // HTTP dates have 1-second resolution; truncate sub-second precision on mtime.
    return Math.floor(lastModified.getTime() / 1000) * 1000 <= since;
}
