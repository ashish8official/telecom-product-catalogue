import { buildConfig, Config, UUID_PATTERN } from './env/build';

/**
 * Application configuration, read once at startup from the environment (and backend/.env).
 *
 * Variables: env/variables.ts (one zod schema, also the source of backend/.env.example and
 * docs/configuration.md). Rules across variables: env/build.ts. An invalid configuration stops the
 * process with every problem listed; `npm run config:check` prints the effective configuration with
 * secrets masked.
 */

export { buildConfig } from './env/build';
export type { ApiKeyEntry, ApiRole, AuthMode, Config, ConfigResult } from './env/build';

export class ConfigError extends Error {
    constructor(public readonly problems: string[]) {
        super(`The configuration is not valid (npm run config:check explains it):\n  - ${problems.join('\n  - ')}`);
        this.name = 'ConfigError';
    }
}

const result = buildConfig();
if (!result.config) throw new ConfigError(result.errors);

export const config: Config = result.config;
/** Things worth knowing about this configuration; logged once at startup (startup.ts). */
export const configWarnings: readonly string[] = result.warnings;
export const configEnvFiles: readonly string[] = result.envFiles;

export const isUuid = (value: unknown): value is string => typeof value === 'string' && UUID_PATTERN.test(value);
