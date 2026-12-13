import { inflateSync } from 'node:zlib';

/**
 * Extracts readable PDF content from `bytes`, inflating `/FlateDecode` streams so tests can
 * inspect drawing and text operators (`re`, `m`, `l`, `Tj`) as well as document objects
 * (`/Type /Page`, `/Subtype /Image`).
 */
export function pdfContent(bytes: ArrayBuffer | Uint8Array): string {
    const raw = Buffer.from(bytes instanceof ArrayBuffer ? new Uint8Array(bytes) : bytes).toString(
        'latin1'
    );
    return raw.replace(
        /(<<(?:(?!<<|>>)[\s\S])*>>\r?\nstream\r?\n)([\s\S]*?)(\r?\nendstream)/g,
        (match, dict: string, body: string, after: string) =>
            /\/Filter\s+\/FlateDecode\b/.test(dict)
                ? `${dict}${inflateSync(Buffer.from(body, 'latin1')).toString('latin1')}${after}`
                : match
    );
}
