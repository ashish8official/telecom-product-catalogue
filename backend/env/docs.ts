import { Group, VARIABLES, VariableName, VariableSpec } from './variables';

/**
 * Renders the configuration documentation from variables.ts, so it cannot drift from the code:
 * backend/.env.example, docs/configuration.md and the table in README.md (`npm run config:docs`;
 * a test fails when they are out of date).
 */

const GENERATED = 'Generated from backend/env/variables.ts by `npm run config:docs`: edit that file, not this one.';
const ORDER: Group[] = ['Database', 'HTTP', 'Authentication', 'Public demo', 'Operations', 'Scripts', 'Tests', 'Set by the platform'];

const entries = () => Object.entries(VARIABLES) as [VariableName, VariableSpec][];
const byGroup = (groups: Group[]) => groups.map((g) => [g, entries().filter(([, s]) => s.group === g)] as const).filter(([, list]) => list.length);

function wrap(textToWrap: string, width = 98, prefix = '# '): string[] {
    const lines: string[] = [];
    let line = '';
    for (const word of textToWrap.split(/\s+/)) {
        if (line && (line + ' ' + word).length > width - prefix.length) {
            lines.push(prefix + line);
            line = word;
        } else line = line ? `${line} ${word}` : word;
    }
    if (line) lines.push(prefix + line);
    return lines;
}

/** backend/.env.example */
export function renderEnvExample(): string {
    const out = [
        '# Telecom Product Catalogue: backend configuration.',
        '# Copy to backend/.env (git-ignored) and adjust. Real environment variables win over this file.',
        '# Every variable with its format and default: docs/configuration.md. Check yours: npm run config:check',
        '# Secrets can come from a file instead: set NAME_FILE=/path/to/file in place of NAME.',
        `# ${GENERATED}`,
    ];
    for (const [group, list] of byGroup(ORDER.filter((g) => g !== 'Set by the platform'))) {
        out.push('', `# --- ${group} ${'-'.repeat(Math.max(3, 94 - group.length))}`);
        for (const [name, spec] of list) {
            out.push('');
            const notes = [spec.default !== undefined ? `Default: ${spec.default}.` : '', spec.deprecated ? `Deprecated: ${spec.deprecated}.` : '']
                .filter(Boolean)
                .join(' ');
            out.push(...wrap(`${spec.description}${notes ? ` ${notes}` : ''}`));
            const value = spec.example ?? (spec.defaultIsValue === false ? '' : spec.default) ?? '';
            out.push(`${spec.active ? '' : '# '}${name}=${value}`);
        }
    }
    return out.join('\n') + '\n';
}

const cell = (s: string) => s.replace(/\\/g, '\\\\').replace(/\|/g, '\\|').replace(/</g, '&lt;').replace(/\n/g, ' ');
const code = (s: string) => '`' + s.replace(/`/g, "'") + '`';

/** docs/configuration.md */
export function renderReference(): string {
    const out = [
        '# Configuration reference',
        '',
        `<!-- ${GENERATED} -->`,
        '',
        'The backend reads these environment variables at startup, and `backend/.env` when present (real environment',
        'variables win). An invalid value stops the process with every problem listed; `npm run config:check` prints',
        'the effective configuration with secrets masked, where each value came from, and warnings.',
        '',
        '**Secrets** (marked 🔒) can also be read from a file: set `NAME_FILE=/path/to/file` instead of `NAME`, the',
        'convention of Docker secrets, Kubernetes and Azure Key Vault mounts.',
        '',
        'Hosted databases (Neon, Supabase and others): [hosted-postgres.md](hosted-postgres.md). Sign-in modes: [access-control.md](access-control.md).',
    ];
    for (const [group, list] of byGroup(ORDER)) {
        out.push('', `## ${group}`, '', '| Variable | Description | Format | Default |', '|---|---|---|---|');
        for (const [name, spec] of list) {
            const description = `${spec.deprecated ? `**Deprecated:** ${spec.deprecated}. ` : ''}${spec.description}`;
            out.push(
                `| ${code(name)}${spec.secret ? ' 🔒' : ''} | ${cell(description)} | ${cell(spec.format)} | ${spec.default !== undefined ? cell(spec.default) : '—'} |`
            );
        }
    }
    return out.join('\n') + '\n';
}

export const README_START = '<!-- config-table:start -->';
export const README_END = '<!-- config-table:end -->';

/** The short table in README.md, between the config-table markers. */
export function renderReadmeTable(): string {
    const rows = entries().filter(([, s]) => s.readme);
    return [
        README_START,
        `<!-- ${GENERATED} -->`,
        '',
        '| Variable | Purpose | Default |',
        '|---|---|---|',
        ...rows.map(([name, s]) => `| ${code(name)} | ${cell(s.description)} | ${s.default !== undefined ? cell(s.default) : '—'} |`),
        '',
        'Every variable, with formats and defaults: [docs/configuration.md](docs/configuration.md). Secrets can also be read from',
        'a file (`NAME_FILE`). Check a configuration with `npm run config:check`.',
        README_END,
    ].join('\n');
}

/** Puts the README table between its markers. Line endings are normalised to \n. */
export function replaceReadmeTable(original: string): string {
    const readme = original.replace(/\r\n/g, '\n');
    const start = readme.indexOf(README_START);
    const end = readme.indexOf(README_END);
    if (start < 0 || end < start) throw new Error(`README.md has no ${README_START} … ${README_END} markers`);
    return readme.slice(0, start) + renderReadmeTable() + readme.slice(end + README_END.length);
}
