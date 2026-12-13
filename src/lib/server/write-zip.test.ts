import { mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import yauzl from 'yauzl';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { writeZip } from './write-zip';

let tempDir: string;

beforeEach(() => {
    tempDir = mkdtempSync(path.join(tmpdir(), 'cellar-write-zip-test-'));
});

afterEach(() => {
    rmSync(tempDir, { recursive: true, force: true });
});

describe('writeZip', () => {
    it('reports exact entry count and byte sizes matching yauzl across all input types', async () => {
        const fileOnDisk = path.join(tempDir, 'disk.txt');
        writeFileSync(fileOnDisk, 'Château Margaux — file payload\n');
        const subDir = path.join(tempDir, 'nested');
        mkdirSync(subDir);
        writeFileSync(path.join(subDir, 'inner.txt'), 'nested file');
        const zipPath = path.join(tempDir, 'mixed.zip');

        // Plain Uint8Array (not a Buffer), multi-byte UTF-8 string, Buffer, file, directory, and
        // Readable stream yielding mixed Uint8Array, Buffer and UTF-8 string chunks.
        const utf8String = 'Échezeaux Grand Cru 🍷 café';
        const buffer = Buffer.from('buffer payload 12345');
        const uint8 = new Uint8Array([0, 1, 2, 253, 254, 255]);
        const stream = Readable.from([
            new Uint8Array([10, 20, 30, 40]),
            Buffer.from('stream-buf'),
            'stream-utf8-éàü'
        ]);

        const stats = await writeZip(zipPath, (archive) => {
            archive.file(fileOnDisk, { name: 'from-file.txt' });
            archive.directory(subDir, 'nested');
            archive.append(utf8String, { name: 'from-string.txt' });
            archive.append(buffer, { name: 'from-buffer.bin' });
            archive.append(uint8 as unknown as Buffer, { name: 'from-uint8.bin' });
            archive.append(stream, { name: 'from-stream.bin' });
            archive.append('', { name: 'empty-dir/' });
        });

        const zip = await yauzl.openPromise(zipPath);
        let yauzlEntries = 0;
        let yauzlUncompressedBytes = 0;
        for await (const entry of zip.eachEntry()) {
            yauzlEntries += 1;
            yauzlUncompressedBytes += entry.uncompressedSize;
        }
        await zip.close();

        expect(stats.entries).toBe(yauzlEntries);
        expect(stats.uncompressedBytes).toBe(yauzlUncompressedBytes);
        expect(stats.compressedBytes).toBe(statSync(zipPath).size);
    });
});
