// ESLint for the whole repository: backend TypeScript (Node), the browser apps (plain scripts, no
// build step), and the Node entry points and tooling scripts. Formatting is Prettier's job
// (.prettierrc.json), so eslint-config-prettier turns off every rule that would overlap with it.
import js from '@eslint/js';
import prettier from 'eslint-config-prettier';
import { defineConfig } from 'eslint/config';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default defineConfig(
    {
        ignores: [
            '**/node_modules/**',
            '**/dist/**',
            'release/**',
            'site/**',
            'coverage/**',
            'vercel-static/**',
            '.vercel/**',
            '.github/modernize/**', // local editor tooling, not part of the project
            'docker/monitoring/**',
        ],
    },
    js.configs.recommended,
    tseslint.configs.recommended,
    {
        files: ['backend/**/*.ts'],
        languageOptions: { globals: globals.node },
        rules: {
            // Database rows and error objects are typed loosely at the driver boundary on purpose.
            '@typescript-eslint/no-explicit-any': 'off',
            // Scripts and tests load modules after setting the environment, so require() is deliberate there.
            '@typescript-eslint/no-require-imports': 'off',
            '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrors: 'none' }],
        },
    },
    {
        // The browser apps are classic scripts sharing globals through window (shared/lib.js, i18n-hi.js).
        files: ['frontend/**/*.js'],
        languageOptions: { sourceType: 'script', globals: { ...globals.browser } },
        rules: { 'no-unused-vars': ['error', { args: 'none', caughtErrors: 'none' }] },
    },
    {
        files: ['api/**/*.js', 'backend/**/*.js', '.github/**/*.js'],
        languageOptions: { sourceType: 'commonjs', globals: globals.node },
        rules: { '@typescript-eslint/no-require-imports': 'off' },
    },
    prettier
);
