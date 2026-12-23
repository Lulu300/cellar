import { readFileSync } from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '#lib/server/db/index.js';
import { mcpTokens } from '#lib/server/db/schema.js';
import { importJson } from '#lib/server/features/backup/json-import.js';
import {
    createManualExport,
    exportCsvTables,
    wipeDatabase
} from '#lib/server/features/backup/service.js';
import { EXPORT_TABLE_NAMES } from '#lib/server/features/backup/export.js';
import { DATA_DIR } from '#lib/server/paths.js';
import { extractZip } from '#lib/server/zip.js';
import { scratchFolder } from '../../../../test/scratch';
import { insertWineDefinition } from '../../../../test/wine';
import { createMcpToken } from './tokens';

const stored = () => db.select().from(mcpTokens).all();

describe('the MCP tokens belong to the installation, not to the cellar', () => {
    let secrets: string[];
    let before: ReturnType<typeof stored>;
    let exported: string;

    beforeAll(async () => {
        await insertWineDefinition();
        const { token } = createMcpToken({ name: 'Claude on my phone', write: true });
        before = stored();
        secrets = [token, before[0].hash, 'Claude on my phone'];
        exported = (await createManualExport(undefined)).file.filename;
    });

    it('are in no JSON export', async () => {
        const folder = scratchFolder('export-');
        const names = await extractZip(path.join(DATA_DIR, exported), folder, () => true);
        expect(names).toEqual(['cellar-export.json']);
        const text = readFileSync(path.join(folder, names[0]), 'utf8');

        expect(text).toContain('wineDefinitions');
        for (const secret of secrets) expect(text).not.toContain(secret);
    });

    it('are in no CSV export', () => {
        const { files } = exportCsvTables({ tables: EXPORT_TABLE_NAMES, delimiter: ',' });

        const text = files.map(({ filename, csv }) => filename + csv).join('\n');
        for (const secret of secrets) expect(text).not.toContain(secret);
    });

    it('stay as they are through a JSON import', async () => {
        await importJson({ filename: exported });

        expect(stored()).toEqual(before);
    });

    it('stay as they are through a wipe of the database', async () => {
        await wipeDatabase();

        expect(stored()).toEqual(before);
    });
});
