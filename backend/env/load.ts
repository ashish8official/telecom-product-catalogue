import fs from 'fs';
import { appSchema, AppSettings, VARIABLES, VariableName } from './variables';

export type Env = Record<string, string | undefined>;

export interface LoadedSettings {
    /** Parsed values, or null when a variable is invalid (see errors). */
    settings: AppSettings | null;
    /** The environment with NAME_FILE secrets read in. */
    env: Env;
    /** Where each variable that is set came from: environment, .env file, or file (NAME_FILE). */
    sources: Partial<Record<VariableName, string>>;
    /** Every problem found, so all can be fixed at once. */
    errors: string[];
}

/**
 * Reads and validates the variables (variables.ts). Secrets may come from a file named by NAME_FILE,
 * the Docker secrets / Kubernetes / Key Vault convention, so they need not sit in the environment.
 */
export function readSettings(raw: Env, envFileKeys: ReadonlySet<string> = new Set()): LoadedSettings {
    const env: Env = { ...raw };
    const errors: string[] = [];
    const sources: Partial<Record<VariableName, string>> = {};

    for (const name of Object.keys(VARIABLES) as VariableName[]) {
        const fileVar = `${name}_FILE`;
        const file = raw[fileVar]?.trim();
        if (file && VARIABLES[name].secret) {
            if (raw[name]?.trim()) {
                errors.push(`${name}: set either ${name} or ${fileVar}, not both`);
                continue;
            }
            try {
                env[name] = fs.readFileSync(file, 'utf8').replace(/\r?\n$/, '');
                sources[name] = `file (${fileVar})`;
            } catch {
                errors.push(`${fileVar}: cannot read ${file}`);
            }
            continue;
        }
        if (file) errors.push(`${fileVar}: only secrets can be read from a file; set ${name} instead`);
        if (raw[name] !== undefined && raw[name] !== '') sources[name] = envFileKeys.has(name) ? '.env file' : 'environment';
    }

    const parsed = appSchema.safeParse(env);
    if (!parsed.success) {
        for (const issue of parsed.error.issues) errors.push(`${issue.path.join('.') || 'configuration'}: ${issue.message}`);
    }
    return { settings: parsed.success ? (parsed.data as AppSettings) : null, env, sources, errors };
}

/** A value for reports: secrets masked, maps and lists summarised. */
export function displayValue(name: VariableName, value: unknown): string {
    if (value === undefined || value === null || value === '') return '';
    if (VARIABLES[name].secret) return value instanceof Map ? `•••• (${value.size} key${value.size === 1 ? '' : 's'})` : '•••• (set)';
    if (value instanceof Map) return `${value.size} entries`;
    if (Array.isArray(value)) return value.join(', ');
    return String(value);
}
