import fs from 'fs';
import path from 'path';
import { renderEnvExample, renderReference, replaceReadmeTable } from '../../env/docs';
import { VARIABLES } from '../../env/variables';

/** The configuration docs are generated from env/variables.ts and must not drift from it. */

const repo = path.resolve(__dirname, '..', '..', '..');
const read = (file: string) => fs.readFileSync(path.join(repo, file), 'utf8').replace(/\r\n/g, '\n');

describe('generated configuration docs (npm run config:docs)', () => {
    it('backend/.env.example is up to date', () => {
        expect(read('backend/.env.example')).toBe(renderEnvExample());
    });

    it('docs/configuration.md is up to date', () => {
        expect(read('docs/configuration.md')).toBe(renderReference());
    });

    it('the README configuration table is up to date', () => {
        const readme = read('README.md');
        expect(readme).toBe(replaceReadmeTable(readme));
    });
});

describe('every variable the code reads is declared', () => {
    it('finds no process.env read outside the configuration modules that is not in env/variables.ts', () => {
        const backend = path.join(repo, 'backend');
        const declared = new Set(Object.keys(VARIABLES));
        // Read by the tooling itself, not configuration of the catalogue.
        const tooling = new Set(['USERNAME', 'USER']);
        const undeclared: string[] = [];
        const walk = (dir: string) => {
            for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
                if (['node_modules', 'dist', 'tests'].includes(entry.name)) continue;
                const full = path.join(dir, entry.name);
                if (entry.isDirectory()) walk(full);
                else if (entry.name.endsWith('.ts')) {
                    for (const m of fs.readFileSync(full, 'utf8').matchAll(/process\.env\.([A-Z][A-Z0-9_]*)|option\('[^']+', '([A-Z][A-Z0-9_]*)'/g)) {
                        const name = m[1] ?? m[2];
                        if (!declared.has(name) && !tooling.has(name)) undeclared.push(`${path.relative(backend, full)}: ${name}`);
                    }
                }
            }
        };
        walk(backend);
        expect(undeclared).toEqual([]);
    });
});
