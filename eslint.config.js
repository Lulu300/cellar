import { fileURLToPath } from 'node:url';
import { includeIgnoreFile } from '@eslint/compat';
import js from '@eslint/js';
import prettier from 'eslint-config-prettier';
import { defineConfig } from 'eslint/config';
import globals from 'globals';
import ts from 'typescript-eslint';
import { loadConfig } from '@sveltejs/load-config';

// Reuse virtual TypeScript files across components. The parser reads this flag at import time.
process.env.SVELTE_ESLINT_PARSER_EXPERIMENTAL_TS_SYS_HOOK ??= '1';
const { default: svelte } = await import('eslint-plugin-svelte');

// The Svelte options live in the sveltekit() plugin of vite.config.ts.
const loaded = await loadConfig(fileURLToPath(new URL('./vite.config.ts', import.meta.url)));
if (!loaded || 'error' in loaded) {
    throw new Error('Cannot read the Svelte options from vite.config.ts', { cause: loaded?.error });
}
const svelteConfig = loaded.config;

const ignoreFile = (name) => includeIgnoreFile(fileURLToPath(new URL(name, import.meta.url)));

const serverFiles = ['src/lib/server/**', 'src/**/*.server.ts', 'src/routes/**/+server.ts'];

const applicationImports = [
    {
        group: ['better-sqlite3'],
        allowTypeImports: true,
        message: 'Use the shared db from #lib/server/db/index.js.'
    },
    {
        group: ['svelte/store'],
        message: 'Use Svelte 5 runes for application state.'
    }
];

export default defineConfig(
    ignoreFile('./.gitignore'),
    // Shared with Prettier, so both tools skip the same files.
    ignoreFile('./.prettierignore'),
    js.configs.recommended,
    ...ts.configs.recommended,
    ...svelte.configs.recommended,
    prettier,
    ...svelte.configs.prettier,
    {
        languageOptions: {
            globals: { ...globals.browser, ...globals.node }
        },
        rules: {
            // typescript-eslint recommends turning no-undef off: TypeScript already reports undefined names.
            // see: https://typescript-eslint.io/troubleshooting/faqs/eslint/#i-get-errors-from-the-no-undef-rule-about-global-variables-not-being-defined-even-though-i-have-lint-rules-that-enable-them
            'no-undef': 'off',

            // The browser code reports to the user, not to a console nobody reads.
            'no-console': 'error',

            // Cellar is served at the root, so plain paths are already correct.
            'svelte/no-navigation-without-resolve': 'off'
        }
    },
    {
        files: ['src/**/*.{js,mjs,ts,svelte}', 'scripts/*.mjs', 'server.js'],
        ignores: ['**/*.test.ts', 'src/test/**', 'src/lib/components/ui/**'],
        rules: {
            // A switch over a union is one decision, regardless of the number of cases.
            complexity: ['error', { max: 20, variant: 'modified' }],
            'max-depth': ['error', 4],
            'max-params': ['error', 8],
            'max-lines-per-function': [
                'error',
                { max: 80, skipBlankLines: true, skipComments: true }
            ],
            // Counts a whole Svelte component: script, markup and style.
            'max-lines': ['error', { max: 500, skipBlankLines: true, skipComments: true }]
        }
    },
    {
        files: ['src/**'],
        ignores: [
            '**/*.test.ts',
            'src/lib/components/ui/**',
            'src/lib/server/db/connection.ts',
            'src/lib/server/db-errors.ts'
        ],
        rules: {
            '@typescript-eslint/no-restricted-imports': ['error', { patterns: applicationImports }]
        }
    },
    {
        // Routes go through the services of src/lib/server/features: only they reach the
        // database. Types stay importable, such as the row types that pages show.
        files: ['src/routes/**'],
        ignores: ['**/*.test.ts'],
        rules: {
            '@typescript-eslint/no-restricted-imports': [
                'error',
                {
                    patterns: [
                        ...applicationImports,
                        {
                            // `#` starts a comment in these gitignore-style patterns.
                            group: [
                                '\\#lib/server/db/*',
                                '$lib/server/db/*',
                                '**/lib/server/db/*',
                                'drizzle-orm',
                                'drizzle-orm/*'
                            ],
                            allowTypeImports: true,
                            message:
                                'Routes reach the database through a service of src/lib/server/features.'
                        },
                        {
                            group: [
                                '\\#lib/server/features/*/repository*',
                                '**/features/*/repository*'
                            ],
                            message: 'Routes call the service of a feature, not its repository.'
                        }
                    ]
                }
            ]
        }
    },
    {
        // The server logs to the container's output, and command-line scripts report through the
        // console.
        files: [...serverFiles, 'scripts/**'],
        rules: { 'no-console': 'off' }
    },
    {
        files: ['**/*.svelte', '**/*.svelte.ts', '**/*.svelte.js', ...serverFiles],
        ignores: ['**/*.test.ts'],
        languageOptions: {
            parserOptions: {
                projectService: true,
                extraFileExtensions: ['.svelte'],
                parser: ts.parser,
                svelteConfig
            }
        },
        rules: {
            // A failure that nobody handles goes unseen in the browser, and stops Node on the server.
            // `void` marks a call that handles its own failures, or leaves them to SvelteKit (goto, invalidate).
            '@typescript-eslint/no-floating-promises': 'error'
        }
    },
    {
        // A callback whose promise is dropped, such as that of a timer. Only on the server: in the
        // components it found no missed failure, and it does not see the handlers of their markup.
        files: serverFiles,
        ignores: ['**/*.test.ts'],
        rules: { '@typescript-eslint/no-misused-promises': 'error' }
    }
);
