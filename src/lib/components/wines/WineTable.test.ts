import { render } from 'svelte/server';
import { describe, expect, it, vi } from 'vitest';
import type { WineListGroupDTO } from '#lib/shared/dto.js';
import WineTable from './WineTable.svelte';

// The session and the wishlist of the page, as the root layout loads them
const pageData = vi.hoisted(() => ({ authenticated: false, wishedWines: {} }));
const viewport = vi.hoisted(() => ({ desktop: true }));
vi.mock('$app/state', () => ({ page: { data: pageData } }));
vi.mock('#lib/utils/media.svelte.js', () => ({
    minWidth: () => ({
        get current() {
            return viewport.desktop;
        }
    })
}));

const wine = {
    definition: {
        id: 'w1',
        name: 'Clos Table',
        producer: null,
        region: 'Bourgogne',
        country: 'France',
        color: 'Rouge',
        colorHex: '#7b1e2b',
        classification: null,
        rating: null,
        imageUrl: '/uploads/wines/label.jpg'
    },
    bottles: [{ availability: 'available' }, { availability: 'available' }]
} as unknown as WineListGroupDTO;

function renderTable(
    authenticated: boolean,
    showImages = true,
    matchCount: number | null = null,
    desktop = true
) {
    pageData.authenticated = authenticated;
    viewport.desktop = desktop;
    const noop = () => {};
    return render(WineTable, {
        props: {
            wines: [{ ...wine, matchCount }],
            imageUrl: () => '/uploads/wines/label.jpg',
            showImages,
            onEdit: noop,
            onDuplicate: noop,
            onAddBottle: noop,
            onShowBottles: noop
        }
    }).body;
}

describe('WineTable', () => {
    // The items of a closed menu are not rendered: the menu itself goes for a visitor, who has no
    // action left in it on a phone.
    it('offers the actions that change the cellar only to a logged-in user', () => {
        const visitor = renderTable(false);
        expect(visitor).toContain('href="/wines/w1"');
        expect(visitor).not.toContain('aria-label="Add bottle of this wine"');
        expect(visitor).not.toContain('aria-label="Wishlist"');
        expect(visitor).not.toContain('>Actions<');
        expect(visitor).not.toContain('aria-label="More actions"');

        const mobileVisitor = renderTable(false, true, null, false);
        expect(mobileVisitor).not.toContain('aria-label="More actions"');

        const user = renderTable(true);
        expect(user).toContain('aria-label="Add bottle of this wine"');
        expect(user).toContain('aria-label="Wishlist"');
        expect(user).toContain('>Actions<');

        const mobileUser = renderTable(true, true, null, false);
        expect(mobileUser).toContain('aria-label="More actions"');
    });

    // On a phone as on a computer, a single layout is rendered with a button opening the wine's bottles.
    it('shows the bottles of a wine on a phone and on a computer, without duplicate DOM', () => {
        for (const desktop of [true, false]) {
            const body = renderTable(false, true, null, desktop);
            expect(body.match(/<button [^\n]*?title="View this wine's bottles"/g)).toHaveLength(1);
        }
    });

    it('keeps the full count and calls out the matching bottles in both layouts', () => {
        for (const desktop of [true, false]) {
            const body = renderTable(false, false, 1, desktop);
            expect(body.match(/1 match out of 2/g)).toHaveLength(1);
            expect(body.match(/2 bottles/g)).toHaveLength(1);
            expect(renderTable(false, true, null, desktop)).not.toContain('match out of');
        }
    });

    it('shows a dash for a wine without a rating, which a screen reader reads as text', () => {
        expect(renderTable(false)).toMatch(
            /<span aria-hidden="true">—<\/span>\s*<span class="sr-only">No rating<\/span>/
        );
    });

    it('drops the thumbnails with the images hidden', () => {
        expect(renderTable(true)).toContain('src="/uploads/thumbs/label.jpg"');
        expect(renderTable(true, false)).not.toContain('<img');
    });
});
