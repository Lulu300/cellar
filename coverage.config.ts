import type { CoverageOptions } from 'vitest/node';

// The minimum test coverage, in % of the lines. `--coverage` checks it: README, "Minimum coverage".
// Each area counts the lines that one suite runs, so that one CI job can tell.

// Each suite counts the files of its areas, those that no test loads included.
const coverageOf = (thresholds: NonNullable<CoverageOptions['thresholds']>): CoverageOptions => ({
    include: Object.keys(thresholds),
    // The tests, the compiled messages, and the shadcn primitives
    exclude: ['**/*.test.ts', 'src/lib/paraglide/**', 'src/lib/components/ui/**'],
    reporter: ['text-summary'],
    thresholds
});

// The floor of a single file: a new one without tests hardly shows in its area.
const FLOOR = { perFile: { lines: 80 } };

/** Of `pnpm test`: the server, the routes, and the code that both sides share. */
export const nodeCoverage = coverageOf({
    'src/{hooks.server.ts,lib/server/**/*.{js,ts}}': { lines: 97 },
    'src/routes/**/*.ts': { lines: 94 },
    // The rest of src/lib/, new folders too, unless their name starts with one of these four
    'src/lib/{*.ts,!(server|components|stores|paraglide)/**/*.ts}': { lines: 96 },
    'src/{hooks.server,lib/server/**/*,routes/**/+server}.{js,ts}': FLOOR
});

// The components without a floor, each with what covers it. None of them writes.
const COVERED_ELSEWHERE = [
    'SectionTabs.svelte', // The tabs of a section, in its layout: the journeys
    'CellarLogo.svelte', // The drawing in the root layout: the journeys
    'NavCount.svelte', // Its badge in the menu: the journeys
    'BarcodeRange.svelte', // Its messages: BarcodeRange.test.ts
    'DrinkingMark.svelte' // The shape of each rank: the pages that `pnpm test` renders
];

/** Of `pnpm test:components`: the interface. */
export const browserCoverage = coverageOf({
    'src/{routes/**/*.svelte,lib/{stores,components}/**/*.{svelte,ts}}': { lines: 95 },
    // Whole names: !(Name).svelte would also leave out NameCard.svelte.
    [`src/lib/components/**/!(${COVERED_ELSEWHERE.join('|')}|*.ts)`]: FLOOR,
    // No floor for the layouts, nor for the files directly in src/routes/: the journeys cover them,
    // and `pnpm test` the redirect to the wines.
    'src/routes/*/**/!(+layout).svelte': FLOOR
});
