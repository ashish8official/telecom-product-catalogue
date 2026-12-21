/**
 * Configuration CLI.
 *
 *   npm run config:check           the effective configuration (secrets masked), where each value came
 *                                  from, warnings and errors; exits 1 when the configuration is invalid
 *   npm run config:docs            regenerate backend/.env.example, docs/configuration.md and the
 *                                  README table from backend/env/variables.ts
 *   npm run config:docs -- --check exit 1 when those files are out of date (CI)
 */
import fs from 'fs';
import path from 'path';
import { buildConfig, REPO_ROOT as repo } from '../env/build';
import { renderEnvExample, renderReference, replaceReadmeTable } from '../env/docs';
import { displayValue } from '../env/load';
import { APP_VARIABLES, VARIABLES } from '../env/variables';

function check(): void {
    const r = buildConfig(process.env);
    console.log(`Configuration files: ${r.envFiles.length ? r.envFiles.join(', ') : 'none (environment only)'}`);
    const width = Math.max(...APP_VARIABLES.map((n) => n.length));
    let group = '';
    for (const name of APP_VARIABLES) {
        const spec = VARIABLES[name];
        const source = r.sources[name];
        const value = r.settings ? (r.settings as Record<string, unknown>)[name] : process.env[name];
        if (!source && spec.default === undefined) continue; // unset and unused
        if (spec.group !== group) {
            group = spec.group;
            console.log(`\n${group}`);
        }
        const shown = source ? displayValue(name, value) : `${spec.default} (default)`;
        console.log(`  ${name.padEnd(width)}  ${shown}${source ? `   [${source}]` : ''}`);
    }
    if (r.config) {
        const c = r.config;
        console.log('\nEffective');
        console.log(`  sign-in        ${c.auth.mode}${c.apiKeys.size ? ` (+ ${c.apiKeys.size} API key(s))` : ''}`);
        console.log(
            `  database       ${c.db.connection.host}:${c.db.connection.port}/${c.db.connection.database} (${c.db.connection.provider}, TLS ${c.db.connection.sslMode})`
        );
        console.log(`  db role        ${c.db.appRole || '(none)'}; pool ${c.db.poolConfig.max}`);
        console.log(`  http           port ${c.port}${c.publicBaseUrl ? `, ${c.publicBaseUrl}` : ''}`);
    }
    if (r.warnings.length) console.log(`\nWarnings\n${r.warnings.map((w) => `  ! ${w}`).join('\n')}`);
    if (r.errors.length) {
        console.log(`\nErrors (the server will not start)\n${r.errors.map((e) => `  x ${e}`).join('\n')}`);
        process.exitCode = 1;
    } else console.log('\nThe configuration is valid.');
}

function docs(onlyCheck: boolean): void {
    const readmePath = path.join(repo, 'README.md');
    const files: [string, string][] = [
        [path.join(repo, 'backend', '.env.example'), renderEnvExample()],
        [path.join(repo, 'docs', 'configuration.md'), renderReference()],
        [readmePath, replaceReadmeTable(fs.readFileSync(readmePath, 'utf8'))],
    ];
    const stale = files.filter(([file, content]) => !fs.existsSync(file) || fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n') !== content);
    if (onlyCheck) {
        if (stale.length) {
            console.error(`Out of date (run npm run config:docs): ${stale.map(([f]) => path.relative(repo, f)).join(', ')}`);
            process.exitCode = 1;
        } else console.log('Configuration docs are up to date.');
        return;
    }
    for (const [file, content] of stale) {
        fs.writeFileSync(file, content);
        console.log(`wrote ${path.relative(repo, file)}`);
    }
    if (!stale.length) console.log('Configuration docs are up to date.');
}

const [command] = process.argv.slice(2).filter((a) => !a.startsWith('--'));
if (command === 'check') check();
else if (command === 'docs') docs(process.argv.includes('--check'));
else {
    console.error('usage: config.ts <check|docs [--check]>');
    process.exitCode = 2;
}
