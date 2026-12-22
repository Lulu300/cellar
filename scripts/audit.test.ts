import { expect, it } from 'vitest';
import { auditReport } from './audit.mjs';

function report(high = 0, critical = 0, moderate = 0) {
    return JSON.stringify({
        metadata: { vulnerabilities: { high, critical, moderate } },
        advisories: high + critical + moderate ? { alert: {} } : {}
    });
}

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
