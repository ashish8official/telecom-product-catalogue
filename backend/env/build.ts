import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import dotenv from 'dotenv';
import type { PoolConfig } from 'pg';
import { isServerless, ResolvedConnection, resolveConnection } from '../db/connection';
import { Env, readSettings } from './load';
import type { ApiKeyEntry as ApiKey, AppSettings, VariableName } from './variables';

/**
 * Builds the application configuration from the environment (and backend/.env) without throwing, so
 * config.ts can refuse to start and `npm run config:check` can explain every problem.
 *
 * Every variable is declared in variables.ts with its zod schema and documentation; this file adds the
 * rules that involve several variables and assembles the configuration object.
 */

/**
 * The repository root: the nearest folder above this file that holds frontend/. The same from the
 * TypeScript source (backend/), compiled output (backend/dist/), the release build and a Vercel bundle.
 */
function findRepoRoot(start: string): string {
    for (let dir = start; ; dir = path.dirname(dir)) {
        if (fs.existsSync(path.join(dir, 'frontend'))) return dir;
        if (path.dirname(dir) === dir) return path.join(start, '..');
    }
}
const repoRoot = findRepoRoot(__dirname);

// backend/.env, wherever the process was started from; also ./.env. Real environment variables win.
const ENV_FILES = [...new Set([path.resolve(process.cwd(), '.env'), path.join(repoRoot, 'backend', '.env')])].filter((f) => fs.existsSync(f));
const keysBeforeDotenv = new Set(Object.keys(process.env));
dotenv.config({ path: ENV_FILES, quiet: true });
const ENV_FILE_KEYS = new Set(Object.keys(process.env).filter((k) => !keysBeforeDotenv.has(k)));

export type ApiRole = 'admin' | 'reader';
export type ApiKeyEntry = ApiKey;

/**
 * How callers are identified (docs/access-control.md). API keys for systems work in every mode.
 *   dev   development default: "sign in as" one of the seeded demo people
 *   oidc  sign in with Microsoft Entra ID (OpenID Connect)
 *   keys  every request needs an API key (managed keys: npm run apikey:create); no console sign-in
 *   demo  public read-only demo: no sign-in, demo operators only, reads and quotes only
 *   open  development only, opt-in: no sign-in, the x-tenant-id header is trusted
 */
export type AuthMode = 'open' | 'keys' | 'dev' | 'oidc' | 'demo';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function packageVersion(): string {
    try {
        return JSON.parse(fs.readFileSync(path.join(repoRoot, 'backend', 'package.json'), 'utf8')).version ?? '0.0.0';
    } catch {
        return '0.0.0';
    }
}

function assemble(s: AppSettings, env: Env, errors: string[], warnings: string[]) {
    const nodeEnv = s.NODE_ENV ?? 'development';
    const isTest = nodeEnv === 'test';
    const isProduction = nodeEnv === 'production';
    const apiKeys = s.API_KEYS;

    // ---- authentication ----
    let mode = s.AUTH_MODE as AuthMode | undefined;
    if (!mode) {
        if (apiKeys.size > 0) mode = 'keys';
        else if (isProduction) errors.push('AUTH_MODE: required when NODE_ENV=production (oidc, keys or demo)');
        else mode = 'dev';
    }
    // API_KEYS holds usable keys in plain text: fine on a developer's machine, never in production,
    // where keys are created with npm run apikey:create and stored only as hashes (api_client).
    if (isProduction && apiKeys.size > 0) {
        errors.push('API_KEYS: not allowed when NODE_ENV=production; create keys with npm run apikey:create (stored only as hashes)');
    }
    if (isProduction && (mode === 'open' || mode === 'dev')) {
        errors.push(`AUTH_MODE=${mode} is for development only; use oidc, keys or demo when NODE_ENV=production`);
    }
    if (mode === 'open') warnings.push('AUTH_MODE=open: no sign-in; anyone who can reach the server can change every operator. Development only.');
    if (mode === 'dev') warnings.push('AUTH_MODE=dev: anyone can sign in as a seeded demo person (npm run db:seed creates them). Development only.');

    // Entra ID: issuer https://login.microsoftonline.com/<tenant id>/v2.0 (single-tenant app registration).
    const issuer = (s.OIDC_ISSUER || (s.ENTRA_TENANT_ID ? `https://login.microsoftonline.com/${s.ENTRA_TENANT_ID}/v2.0` : '')).replace(/\/+$/, '');
    const oidc = {
        issuer,
        clientId: s.OIDC_CLIENT_ID ?? '',
        clientSecret: s.OIDC_CLIENT_SECRET ?? '',
        redirectUri: s.OIDC_REDIRECT_URI ?? '',
        scopes: s.OIDC_SCOPES ?? 'openid profile email',
        /** Display name of the identity provider on the sign-in button. */
        providerName: s.OIDC_PROVIDER_NAME ?? 'Microsoft',
    };
    if (mode === 'oidc') {
        const missing = [
            !oidc.issuer && 'ENTRA_TENANT_ID (or OIDC_ISSUER)',
            !oidc.clientId && 'OIDC_CLIENT_ID',
            !oidc.clientSecret && 'OIDC_CLIENT_SECRET',
            !oidc.redirectUri && 'OIDC_REDIRECT_URI',
        ].filter(Boolean);
        if (missing.length) errors.push(`AUTH_MODE=oidc needs ${missing.join(', ')}`);
        if (isProduction && oidc.redirectUri && !oidc.redirectUri.startsWith('https://')) errors.push('OIDC_REDIRECT_URI: must use https in production');
        if (!s.SESSION_SECRET) {
            if (isProduction) errors.push('SESSION_SECRET: required (at least 32 characters) with AUTH_MODE=oidc in production');
            else warnings.push('SESSION_SECRET is not set: a random one is used, so sign-ins in progress fail after a restart or on another instance.');
        }
    }

    // ---- HTTP ----
    if (s.BASE_URL) warnings.push('BASE_URL is deprecated: rename it to PUBLIC_BASE_URL.');
    const publicBaseUrl = s.PUBLIC_BASE_URL ?? s.BASE_URL ?? null;

    // ---- operations ----
    if (isProduction && !s.METRICS_TOKEN) warnings.push('METRICS_TOKEN is not set: /metrics is hidden (404) in production.');
    if (!s.FOUR_EYES_ON_RELEASE)
        warnings.push('FOUR_EYES_ON_RELEASE=false: someone who changed a version may release it (approval still needs a second person).');

    // ---- database ----
    let connection: ResolvedConnection | null = null;
    try {
        connection = resolveConnection(env, {
            isTest,
            defaultDatabase: isTest ? env.PGDATABASE_TEST?.trim() || 'catalogue_test' : (s.PGDATABASE ?? 'catalogue_db'),
            defaultPort: 5432,
        });
        warnings.push(...connection.notes);
    } catch (err) {
        errors.push(err instanceof Error ? err.message : String(err));
    }
    if (!s.DB_APP_ROLE) {
        if (isProduction) errors.push('DB_APP_ROLE: must not be empty in production (row-level security keeps operators apart)');
        else warnings.push('DB_APP_ROLE is empty: requests do not switch to the row-level-security role, so operators are not kept apart by the database.');
    }
    if (!connection || !mode) return null;

    const serverless = isServerless(env);
    const common: PoolConfig = {
        // Serverless platforms run many small instances, each with its own pool: keep each one small.
        max: s.PGPOOL_MAX ?? (serverless ? 3 : 10),
        idleTimeoutMillis: serverless ? 10_000 : 30_000,
        // Hosted databases that scale to zero (Neon) can take a few seconds to wake up.
        connectionTimeoutMillis: s.PG_CONNECT_TIMEOUT_MS,
        statement_timeout: s.PG_STATEMENT_TIMEOUT_MS,
        application_name: 'product-catalogue',
        ssl: connection.ssl,
    };
    const poolConfig: PoolConfig = connection.connectionString
        ? { ...common, connectionString: connection.connectionString }
        : { ...common, host: connection.host, port: connection.port, user: s.PGUSER, password: s.PGPASSWORD, database: connection.database };

    return {
        env: nodeEnv,
        isTest,
        isProduction,
        version: packageVersion(),
        /** Express "trust proxy". Default: loopback, or every hop on Vercel, whose edge is the only way in. */
        trustProxy: s.TRUST_PROXY ?? (env.VERCEL ? true : 'loopback'),
        port: s.PORT as number,
        /** Externally visible base URL for API href values; derived from each request when null. */
        publicBaseUrl,
        corsOrigins: s.CORS_ORIGINS,
        logLevel: s.LOG_LEVEL ?? (isTest ? 'silent' : 'info'),
        apiKeys,
        auth: {
            mode,
            oidc,
            demoTenantIds: s.DEMO_TENANT_IDS,
            sessionSecret: s.SESSION_SECRET || crypto.randomBytes(32).toString('hex'),
            idleMinutes: s.SESSION_IDLE_MINUTES as number,
            absoluteHours: s.SESSION_ABSOLUTE_HOURS as number,
            /** Cookies are Secure when the app is served over https. */
            secureCookies: isProduction || (publicBaseUrl ?? '').startsWith('https://') || oidc.redirectUri.startsWith('https://'),
        },
        /** Database queries slower than this are logged as warnings and counted in /metrics. */
        slowQueryMs: s.LOG_SLOW_QUERY_MS as number,
        rateLimits: {
            perMinute: s.RATE_LIMIT_PER_MINUTE as number,
            quotePerMinute: s.RATE_LIMIT_QUOTE_PER_MINUTE as number,
            signInPerMinute: s.RATE_LIMIT_SIGNIN_PER_MINUTE as number,
        },
        /** Bearer token Prometheus must send to read /metrics. Without it, /metrics is hidden in production. */
        metricsToken: s.METRICS_TOKEN ?? null,
        /** Four-eyes rule (docs/access-control.md §8); release follows it unless this is false. */
        fourEyesOnRelease: s.FOUR_EYES_ON_RELEASE,
        db: {
            poolConfig,
            database: connection.database,
            connection,
            /** Role each API request runs as, so row-level security confines it to one operator (migration 023). */
            appRole: s.DB_APP_ROLE,
        },
        paths: {
            migrations: path.join(repoRoot, 'database', 'migrations'),
            seeds: path.join(repoRoot, 'database', 'seeds'),
            sqlTests: path.join(repoRoot, 'database', 'tests'),
            frontend: path.join(repoRoot, 'frontend'),
        },
    };
}

export type Config = NonNullable<ReturnType<typeof assemble>>;

export interface ConfigResult {
    config: Config | null;
    errors: string[];
    warnings: string[];
    settings: AppSettings | null;
    sources: Partial<Record<VariableName, string>>;
    /** .env files that were read, in order. */
    envFiles: string[];
}

/** Builds the configuration from an environment without throwing: for `npm run config:check` and tests. */
export function buildConfig(raw: Env = process.env): ConfigResult {
    const loaded = readSettings(raw, ENV_FILE_KEYS);
    const warnings: string[] = [];
    const errors = [...loaded.errors];
    const config = loaded.settings ? assemble(loaded.settings, loaded.env, errors, warnings) : null;
    return { config: errors.length ? null : config, errors, warnings, settings: loaded.settings, sources: loaded.sources, envFiles: ENV_FILES };
}

export const UUID_PATTERN = UUID_RE;
/** The repository root (README.md, docs/, frontend/, database/). */
export const REPO_ROOT = repoRoot;
