import { spawnSync } from 'node:child_process';

// pnpm exits 1 even for moderate alerts. Accept that exit only with a valid report.
/** @param {string} output @param {number | null} status */
export function auditReport(output, status) {
    const report = JSON.parse(output);
    if (report.error) throw new Error(JSON.stringify(report.error));
    const { high, critical } = report.metadata.vulnerabilities;
    const alerts = Object.values(report.advisories);
    const ok = status === 0 || (status === 1 && alerts.length > 0);
    if (!ok || high !== 0 || critical !== 0) throw new Error('Dependency audit failed');
}

if (import.meta.main) {
    const { stdout, status, error } = spawnSync(
        'pnpm',
        ['audit', '--json', ...process.argv.slice(2)],
        {
            encoding: 'utf8',
            maxBuffer: 64 * 1024 * 1024,
            stdio: ['ignore', 'pipe', 'inherit']
        }
    );
    if (error) throw error;
    process.stdout.write(stdout);
    auditReport(stdout, status);
}
