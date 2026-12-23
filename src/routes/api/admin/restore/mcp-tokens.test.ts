import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '#lib/server/db/connection.js';
import { db } from '#lib/server/db/index.js';
import { appSettings, mcpTokens } from '#lib/server/db/schema.js';
import { getAppSetting, setAppSetting } from '#lib/server/features/settings/repository.js';
import { authenticateMcp } from '#lib/server/features/mcp/token.js';
import {
    createMcpToken,
    revokeMcpToken,
    SINGLE_TOKEN_ID
} from '#lib/server/features/mcp/tokens.js';
import { hashToken } from '#lib/server/session.js';
import { migrationsBefore } from '../../../../test/database';
import { fakeEvent } from '../../../../test/event';
import { backupZip, restore } from '../../../../test/restore';

const stored = () => db.select().from(mcpTokens).all();
const opens = (token: string) =>
    authenticateMcp(fakeEvent({ headers: { authorization: `Bearer ${token}` } })) === null;

const nextWrite = () => getAppSetting('mcp_write_allowed')?.value;

/** Puts settings in a backup, as the versions before 1.15.0 kept their token. */
const withSettings = (settings: Record<string, string>) => (backup: Db) => {
    for (const [key, value] of Object.entries(settings))
        backup.insert(appSettings).values({ key, value }).run();
};
const before1_15 = () => ({ migrationsFolder: migrationsBefore('0027_mcp_tokens') });

beforeEach(() => {
    db.delete(mcpTokens).run();
    db.delete(appSettings).run();
});

describe('POST /api/admin/restore and the MCP tokens', () => {
    it('keeps those of the instance as they are, whatever the backup holds', async () => {
        const phone = createMcpToken({ name: 'Phone', write: false });
        const desktop = createMcpToken({ name: 'Desktop', write: true });
        db.update(mcpTokens)
            .set({ lastUsedAt: new Date('2026-12-01') })
            .run();
        const instance = stored();

        const response = await restore(
            backupZip((backup) => {
                // The same token, when it could still write, and one revoked since
                backup
                    .insert(mcpTokens)
                    .values([
                        { ...instance[0], name: 'Old name', write: true },
                        { name: 'Desktop', hash: hashToken('revoked'), sample: 'oked', write: true }
                    ])
                    .run();
            })
        );

        expect(response.status).toBe(200);
        expect(stored()).toEqual(instance);
        expect([phone.token, desktop.token, 'revoked'].map(opens)).toEqual([true, true, false]);
    });

    it('never brings back a token of a backup of an earlier version', async () => {
        const { token } = createMcpToken({ name: 'MCP token', write: false });
        const instance = stored();
        const zip = backupZip(
            withSettings({ mcp_token_hash: hashToken('revoked'), mcp_write_allowed: 'true' }),
            before1_15()
        );

        expect((await restore(zip)).status).toBe(200);

        expect(stored()).toEqual(instance);
        expect([token, 'revoked'].map(opens)).toEqual([true, false]);
        expect(getAppSetting('mcp_token_hash')).toBeUndefined();
        expect(nextWrite()).toBeUndefined();
    });

    it('leaves without tokens an instance that has none, from a new or an old backup', async () => {
        const old = { id: SINGLE_TOKEN_ID, name: 'MCP token', hash: hashToken('revoked') };
        await restore(backupZip((backup) => backup.insert(mcpTokens).values(old).run()));
        expect(stored()).toEqual([]);

        await restore(backupZip(withSettings({ mcp_token_hash: old.hash }), before1_15()));
        expect(stored()).toEqual([]);
        expect(opens('revoked')).toBe(false);
    });

    it('brings back no token of a backup of its own, revoked since', async () => {
        const { id, token } = createMcpToken({ name: 'Phone', write: true });
        const row = stored()[0];
        const zip = backupZip((backup) => backup.insert(mcpTokens).values(row).run());
        revokeMcpToken(id);

        await restore(zip);
        expect(opens(token)).toBe(false);
    });

    it.each([
        ['absent', undefined],
        ['present', 'true']
    ])('keeps the choice of /api/admin/mcp-token as it is: %s', async (_, choice) => {
        if (choice) setAppSetting('mcp_write_allowed', choice);
        const other = choice ? 'false' : 'true';

        await restore(backupZip(withSettings({ mcp_write_allowed: other }), before1_15()));
        expect(nextWrite()).toBe(choice);

        await restore(backupZip(withSettings({ mcp_write_allowed: other })));
        expect(nextWrite()).toBe(choice);
    });
});
