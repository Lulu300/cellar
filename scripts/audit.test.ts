import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { auditReport } from './audit.mjs';

function report(high = 0, critical = 0, moderate = 0) {
    return JSON.stringify({
        metadata: { vulnerabilities: { high, critical, moderate } },
        advisories: high + critical + moderate ? { alert: {} } : {}
    });
}

it.skipIf(process.platform === 'win32')(
    'runs the shebang-less pnpm launcher with literal arguments',
    () => {
        const dir = mkdtempSync(join(tmpdir(), 'cellar-audit-'));
        try {
            writeFileSync(
                join(dir, 'pnpm'),
                `[ "$#" = 5 ] && [ "$1 $2 $3 $4" = "audit --json --prod --no-optional" ] && [ "$5" = 'a b' ] || exit 2
echo '${report()}'`,
                { mode: 0o755 }
            );
            const run = spawnSync(
                process.execPath,
                ['scripts/audit.mjs', '--prod', '--no-optional', 'a b'],
                {
                    env: { ...process.env, PATH: `${dir}:${process.env.PATH}` },
                    encoding: 'utf8'
                }
            );
            expect(run.status, run.stderr).toBe(0);
            expect(run.stdout.trim()).toBe(report());
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    }
);

it('accepts clean reports and lower-severity findings', () => {
    expect(() => auditReport(report(), 0)).not.toThrow();
    expect(() => auditReport(report(0, 0, 1), 1)).not.toThrow();
});

it('rejects high and critical findings even with a successful process exit', () => {
    expect(() => auditReport(report(1), 0)).toThrow();
    expect(() => auditReport(report(0, 1), 0)).toThrow();
});

it('fails closed on registry errors, malformed reports and unexpected exits', () => {
    expect(() => auditReport('{"error":"offline"}', 1)).toThrow('offline');
    for (const invalid of ['', '{}', 'invalid']) {
        expect(() => auditReport(invalid, 0)).toThrow();
    }
    expect(() => auditReport(report(), 1)).toThrow();
    expect(() => auditReport(report(0, 0, 1), 2)).toThrow();
});
