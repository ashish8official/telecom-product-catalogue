import crypto from 'crypto';
import path from 'path';
import dotenv from 'dotenv';
import type { PoolConfig } from 'pg';

// Load backend/.env regardless of the directory the process was started from.
dotenv.config({
    path: [path.resolve(process.cwd(), '.env'), path.join(__dirname, '.env'), path.join(__dirname, '..', '.env')],
    quiet: true,
});

export type ApiRole = 'admin' | 'reader';

export interface ApiKeyEntry {
    tenantId: string;
    role: ApiRole;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * API_KEYS format: "<key>:<tenant uuid>:<admin|reader>" entries separated by ";" or ",".
 * When no keys are configured the API runs in open development mode and trusts the
 * x-tenant-id header. That mode is refused when NODE_ENV=production.
 */
function parseApiKeys(raw: string | undefined): Map<string, ApiKeyEntry> {
    const keys = new Map<string, ApiKeyEntry>();
    if (!raw) return keys;
    for (const entry of raw.split(/[;,]/).map((s) => s.trim()).filter(Boolean)) {
        const [key, tenantId, role = 'admin'] = entry.split(':').map((s) => s.trim());
        if (!key || key.length < 16) throw new Error('API_KEYS: every key must be at least 16 characters long');
        if (!tenantId || !UUID_RE.test(tenantId)) throw new Error('API_KEYS: every entry needs a tenant UUID');
        if (role !== 'admin' && role !== 'reader') throw new Error('API_KEYS: role must be "admin" or "reader"');
        keys.set(key, { tenantId: tenantId.toLowerCase(), role });
    }
    return keys;
}

const env = process.env.NODE_ENV || 'development';
const isTest = env === 'test';

function intFromEnv(name: string, fallback: number): number {
    const raw = process.env[name];
    if (raw === undefined || raw === '') return fallback;
    const parsed = Number.parseInt(raw, 10);
    if (Number.isNaN(parsed)) throw new Error(`${name} must be an integer`);
    return parsed;
}

function buildDbConfig(): { poolConfig: PoolConfig; database: string } {
    const common: PoolConfig = {
        max: intFromEnv('PGPOOL_MAX', 10),
        idleTimeoutMillis: 30_000,
        connectionTimeoutMillis: 10_000,
        statement_timeout: intFromEnv('PG_STATEMENT_TIMEOUT_MS', 30_000),
        application_name: 'product-catalogue',
    };

    // Tests always run against a dedicated database so they can never touch real catalogue data.
    const url = isTest ? process.env.TEST_DATABASE_URL : process.env.DATABASE_URL;
    if (url) {
        const database = new URL(url).pathname.replace(/^\//, '');
        return { poolConfig: { ...common, connectionString: url }, database };
    }

    const database = isTest
        ? process.env.PGDATABASE_TEST || 'catalogue_test'
        : process.env.PGDATABASE || 'catalogue_db';

    return {
        database,
        poolConfig: {
            ...common,
            host: process.env.PGHOST || 'localhost',
            port: intFromEnv('PGPORT', 5433),
            user: process.env.PGUSER || 'postgres',
            password: process.env.PGPASSWORD,
            database,
        },
    };
}

const db = {
    ...buildDbConfig(),
    /**
     * Database role each API request runs as, so row-level security confines it to one operator
     * (migration 023). Set DB_APP_ROLE= (empty) only to diagnose; never in production.
     */
    appRole: process.env.DB_APP_ROLE === undefined ? 'catalogue_app' : process.env.DB_APP_ROLE.trim(),
};
if (db.appRole && !/^[a-z_][a-z0-9_]*$/.test(db.appRole)) throw new Error('DB_APP_ROLE must be a plain role name');
const apiKeys = parseApiKeys(process.env.API_KEYS);

/**
 * How people sign in to the console (docs/access-control.md §7). API keys for systems work in every mode.
 *   open  development only: the x-tenant-id header is trusted, no sign-in (the original behaviour)
 *   keys  every request needs an API key (API_KEYS); no console sign-in
 *   dev   development only: "sign in as" one of the seeded demo users
 *   oidc  sign in with Microsoft Entra ID (OpenID Connect)
 */
export type AuthMode = 'open' | 'keys' | 'dev' | 'oidc';

function buildAuthConfig() {
    const raw = (process.env.AUTH_MODE || '').trim().toLowerCase();
    const mode: AuthMode = (raw || (apiKeys.size > 0 ? 'keys' : 'open')) as AuthMode;
    if (!['open', 'keys', 'dev', 'oidc'].includes(mode)) throw new Error('AUTH_MODE must be open, keys, dev or oidc');
    if (mode === 'keys' && apiKeys.size === 0) throw new Error('AUTH_MODE=keys needs API_KEYS');
    if (env === 'production' && (mode === 'open' || mode === 'dev')) {
        throw new Error(`AUTH_MODE=${mode} is for development only; use oidc (or keys) when NODE_ENV=production`);
    }

    // Entra ID: issuer https://login.microsoftonline.com/<tenant id>/v2.0 (single-tenant app registration).
    const entraTenant = (process.env.ENTRA_TENANT_ID || '').trim();
    const issuer = ((process.env.OIDC_ISSUER || '').trim() || (entraTenant ? `https://login.microsoftonline.com/${entraTenant}/v2.0` : '')).replace(/\/+$/, '');
    const oidc = {
        issuer,
        clientId: (process.env.OIDC_CLIENT_ID || '').trim(),
        clientSecret: process.env.OIDC_CLIENT_SECRET || '',
        redirectUri: (process.env.OIDC_REDIRECT_URI || '').trim(),
        scopes: (process.env.OIDC_SCOPES || 'openid profile email').trim(),
        /** Display name of the identity provider on the sign-in button. */
        providerName: (process.env.OIDC_PROVIDER_NAME || 'Microsoft').trim(),
    };
    if (mode === 'oidc') {
        const missing = [
            !oidc.issuer && 'ENTRA_TENANT_ID (or OIDC_ISSUER)',
            !oidc.clientId && 'OIDC_CLIENT_ID',
            !oidc.clientSecret && 'OIDC_CLIENT_SECRET',
            !oidc.redirectUri && 'OIDC_REDIRECT_URI',
        ].filter(Boolean);
        if (missing.length) throw new Error(`AUTH_MODE=oidc needs ${missing.join(', ')}`);
        if (env === 'production' && !oidc.redirectUri.startsWith('https://')) throw new Error('OIDC_REDIRECT_URI must use https in production');
    }

    // Signs the short-lived sign-in state cookie. Random per process when unset (fine for one instance).
    const sessionSecret = process.env.SESSION_SECRET || '';
    if (env === 'production' && mode === 'oidc' && sessionSecret.length < 32) {
        throw new Error('SESSION_SECRET (at least 32 characters) is required when NODE_ENV=production');
    }
    return {
        mode,
        oidc,
        sessionSecret: sessionSecret || crypto.randomBytes(32).toString('hex'),
        idleMinutes: intFromEnv('SESSION_IDLE_MINUTES', 30),
        absoluteHours: intFromEnv('SESSION_ABSOLUTE_HOURS', 12),
        /** Cookies are Secure when the app is served over https. */
        secureCookies: env === 'production' || (process.env.PUBLIC_BASE_URL || '').startsWith('https://') || oidc.redirectUri.startsWith('https://'),
    };
}

const auth = buildAuthConfig();

export const config = {
    env,
    isTest,
    isProduction: env === 'production',
    port: intFromEnv('PORT', 8080),
    /** Optional externally visible base URL used for TMF620 href values. Derived from the request when unset. */
    publicBaseUrl: (process.env.PUBLIC_BASE_URL || process.env.BASE_URL || '').replace(/\/+$/, '') || null,
    corsOrigins: (process.env.CORS_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean),
    logLevel: (process.env.LOG_LEVEL || (isTest ? 'silent' : 'info')).toLowerCase(),
    apiKeys,
    auth,
    /**
     * Four-eyes rule (docs/access-control.md §8): nobody approves a version whose content they changed.
     * Release follows the same rule unless FOUR_EYES_ON_RELEASE=false (decision D4).
     */
    /** Database queries slower than this are logged as warnings and counted in /metrics. */
    slowQueryMs: intFromEnv('LOG_SLOW_QUERY_MS', 500),
    /**
     * Bearer token Prometheus must send to read /metrics. Required in production (without it
     * /metrics answers 404 there); optional in development.
     */
    metricsToken: process.env.METRICS_TOKEN || null,
    fourEyesOnRelease: (process.env.FOUR_EYES_ON_RELEASE || 'true').toLowerCase() !== 'false',
    db,
    paths: {
        migrations: path.join(__dirname, '..', 'database', 'migrations'),
        seeds: path.join(__dirname, '..', 'database', 'seeds'),
        sqlTests: path.join(__dirname, '..', 'database', 'tests'),
        frontend: path.join(__dirname, '..', 'frontend'),
    },
};

export const isUuid = (value: unknown): value is string => typeof value === 'string' && UUID_RE.test(value);
