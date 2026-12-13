import { render } from 'svelte/server';
import { describe, expect, it } from 'vitest';
import { useLocale } from '../../../test/locale';
import { m } from '#lib/paraglide/messages.js';
import CaseTargetPicker from './CaseTargetPicker.svelte';

describe('case destination', () => {
    it('offers to clear only an optional case', () => {
        useLocale('en');
        const hint = m['admin.storage_location_hint']();
        const picker = (required: boolean) =>
            render(CaseTargetPicker, {
                props: { caseId: 'target', bottles: [], required, hint }
            }).body;
        const optional = picker(false);
        const mandatory = picker(true);
        for (const text of [m['bottles.clear_location'](), hint]) {
            expect(optional).toContain(text);
            expect(mandatory).not.toContain(text);
        }
    });
});
