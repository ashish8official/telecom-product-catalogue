import { z } from 'zod';

/**
 * Every environment variable the catalogue reads, in one place. Each entry carries the zod schema that
 * validates and converts it, and the documentation shown in backend/.env.example and
 * docs/configuration.md, which are generated from this file (`npm run config:docs`), so the code,
 * the example file and the docs cannot disagree.
 *
 * Only `scope: 'app'` variables are validated at startup; the others are documented for the scripts,
 * the tests and the hosting platform.
 */

export type Group = 'Database' | 'HTTP' | 'Authentication' | 'Public demo' | 'Operations' | 'Scripts' | 'Tests' | 'Set by the platform';
export type Scope = 'app' | 'scripts' | 'tests' | 'platform';

interface Kind<S extends z.ZodTypeAny> {
    schema: S;
    /** Human-readable default, or undefined when unset means "not used". */
    default?: string;
    /** False when `default` describes behaviour rather than being a value one could write. */
    defaultIsValue?: boolean;
    format: string;
}

export interface VariableSpec<S extends z.ZodTypeAny = z.ZodTypeAny> extends Kind<S> {
    group: Group;
    scope: Scope;
    description: string;
    /** Value written to .env.example. */
    example?: string;
    /** Written uncommented in .env.example: the settings most people change. */
    active?: boolean;
    /** Masked in reports. Secrets can also be read from a file named by NAME_FILE. */
    secret?: boolean;
    /** Listed in the README's short configuration table. */
    readme?: boolean;
    deprecated?: string;
}

// ---- kinds -------------------------------------------------------------------------------------------

const raw = z.string().optional();
const text = (s: string | undefined) => (s ?? '').trim();
type Ctx = z.RefinementCtx;
const fail = (ctx: Ctx, message: string) => {
    ctx.addIssue({ code: 'custom', message });
    return z.NEVER;
};

function int(def: number | undefined, min: number, max: number, defaultText?: string): Kind<z.ZodType<number | undefined>> {
    return {
        format: `whole number ${min}–${max}`,
        default: defaultText ?? (def === undefined ? undefined : String(def)),
        defaultIsValue: defaultText === undefined,
        schema: raw.transform((v, ctx) => {
            const s = text(v);
            if (!s) return def;
            if (!/^-?\d+$/.test(s)) return fail(ctx, 'must be a whole number');
            const n = Number(s);
            if (n < min || n > max) return fail(ctx, `must be between ${min} and ${max}`);
            return n;
        }) as z.ZodType<number | undefined>,
    };
}

function str(def?: string): Kind<z.ZodType<string | undefined>> {
    return { format: 'text', default: def, schema: raw.transform((v) => text(v) || def) as z.ZodType<string | undefined> };
}

function bool(def: boolean): Kind<z.ZodType<boolean>> {
    return {
        format: 'true or false',
        default: String(def),
        schema: raw.transform((v, ctx) => {
            const s = text(v).toLowerCase();
            if (!s) return def;
            if (['true', '1', 'yes'].includes(s)) return true;
            if (['false', '0', 'no'].includes(s)) return false;
            return fail(ctx, 'must be true or false');
        }) as z.ZodType<boolean>,
    };
}

function oneOf<T extends string>(values: readonly T[], def?: T, defaultText?: string): Kind<z.ZodType<T | undefined>> {
    return {
        format: values.join(' | '),
        default: defaultText ?? def,
        defaultIsValue: defaultText === undefined,
        schema: raw.transform((v, ctx) => {
            const s = text(v).toLowerCase();
            if (!s) return def;
            if (!(values as readonly string[]).includes(s)) return fail(ctx, `must be one of ${values.join(', ')}`);
            return s as T;
        }) as z.ZodType<T | undefined>,
    };
}

function httpUrl(): Kind<z.ZodType<string | undefined>> {
    return {
        format: 'http(s) URL',
        schema: raw.transform((v, ctx) => {
            const s = text(v).replace(/\/+$/, '');
            if (!s) return undefined;
            if (!/^https?:\/\/[^\s/]+/i.test(s)) return fail(ctx, 'must be an http:// or https:// URL');
            return s;
        }) as z.ZodType<string | undefined>,
    };
}

function postgresUrl(): Kind<z.ZodType<string | undefined>> {
    return {
        format: 'postgres:// URL',
        schema: raw.transform((v, ctx) => {
            const s = text(v);
            if (!s) return undefined;
            if (!/^postgres(ql)?:\/\//i.test(s)) return fail(ctx, 'must start with postgres:// or postgresql://');
            return s;
        }) as z.ZodType<string | undefined>,
    };
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function uuidList(def: string[], defaultText: string): Kind<z.ZodType<string[]>> {
    return {
        format: 'comma-separated UUIDs',
        default: defaultText,
        defaultIsValue: false,
        schema: raw.transform((v, ctx) => {
            const ids = (text(v) || def.join(','))
                .split(/[;,]/)
                .map((s) => s.trim().toLowerCase())
                .filter(Boolean);
            if (!ids.length) return fail(ctx, 'must name at least one operator UUID');
            const bad = ids.filter((id) => !UUID_RE.test(id));
            if (bad.length) return fail(ctx, `not a UUID: ${bad.join(', ')}`);
            return ids;
        }) as z.ZodType<string[]>,
    };
}

export interface ApiKeyEntry {
    tenantId: string;
    role: 'admin' | 'reader';
}

function apiKeys(): Kind<z.ZodType<Map<string, ApiKeyEntry>>> {
    return {
        format: '<key>:<tenant uuid>:<admin|reader>, separated by ;',
        schema: raw.transform((v, ctx) => {
            const keys = new Map<string, ApiKeyEntry>();
            for (const [i, entry] of text(v)
                .split(/[;,]/)
                .map((s) => s.trim())
                .filter(Boolean)
                .entries()) {
                const [key, tenantId, role = 'admin'] = entry.split(':').map((s) => s.trim());
                // Never echo the key itself in an error message.
                if (!key || key.length < 16) return fail(ctx, `entry ${i + 1}: the key must be at least 16 characters long`);
                if (!tenantId || !UUID_RE.test(tenantId)) return fail(ctx, `entry ${i + 1}: needs a tenant UUID`);
                if (role !== 'admin' && role !== 'reader') return fail(ctx, `entry ${i + 1}: role must be admin or reader`);
                keys.set(key, { tenantId: tenantId.toLowerCase(), role });
            }
            return keys;
        }) as z.ZodType<Map<string, ApiKeyEntry>>,
    };
}

function trustProxy(): Kind<z.ZodType<boolean | number | string | undefined>> {
    return {
        format: 'true | false | hop count | addresses',
        default: 'loopback (every hop on Vercel)',
        defaultIsValue: false,
        schema: raw.transform((v) => {
            const s = text(v);
            if (!s) return undefined;
            if (s === 'true' || s === 'false') return s === 'true';
            if (/^\d+$/.test(s)) return Number(s);
            return s;
        }) as z.ZodType<boolean | number | string | undefined>,
    };
}

function origins(): Kind<z.ZodType<string[]>> {
    return {
        format: 'comma-separated origins',
        schema: raw.transform((v, ctx) => {
            const list = text(v)
                .split(',')
                .map((s) => s.trim().replace(/\/+$/, ''))
                .filter(Boolean);
            const bad = list.filter((o) => !/^https?:\/\/[^/\s]+$/i.test(o));
            if (bad.length) return fail(ctx, `not an origin (scheme://host[:port]): ${bad.join(', ')}`);
            return list;
        }) as z.ZodType<string[]>,
    };
}

function roleName(def: string): Kind<z.ZodType<string>> {
    return {
        format: 'role name, or empty to switch off',
        default: def,
        schema: raw.transform((v, ctx) => {
            if (v === undefined) return def;
            const s = v.trim();
            if (s && !/^[a-z_][a-z0-9_]*$/.test(s)) return fail(ctx, 'must be a plain role name (a-z, 0-9, _)');
            return s;
        }) as z.ZodType<string>,
    };
}

function secretText(minLength = 0): Kind<z.ZodType<string | undefined>> {
    return {
        format: minLength ? `at least ${minLength} characters` : 'text',
        schema: raw.transform((v, ctx) => {
            const s = v ?? '';
            if (!s.trim()) return undefined;
            if (s.length < minLength) return fail(ctx, `must be at least ${minLength} characters long`);
            return s;
        }) as z.ZodType<string | undefined>,
    };
}

const v = <S extends z.ZodTypeAny>(kind: Kind<S>, meta: Omit<VariableSpec<S>, keyof Kind<S>>): VariableSpec<S> => ({ ...kind, ...meta });

export const SEED_TENANT_IDS = ['37000000-0000-4000-a000-000000000000', '17000000-0000-4000-a000-000000000000', '27000000-0000-4000-a000-000000000000'];

// ---- the variables -------------------------------------------------------------------------------------

export const VARIABLES = {
    // Database
    DATABASE_URL: v(postgresUrl(), {
        group: 'Database',
        scope: 'app',
        secret: true,
        readme: true,
        description:
            'Connection URL. With a URL set, the PG* connection settings below are ignored. Neon, Supabase and other hosted servers: docs/hosted-postgres.md.',
        example: 'postgres://postgres:YOUR_PASSWORD@localhost:5432/catalogue_db',
    }),
    DATABASE_URL_UNPOOLED: v(postgresUrl(), {
        group: 'Database',
        scope: 'app',
        secret: true,
        description: "Direct connection URL; preferred over DATABASE_URL. Set by Vercel's Neon integration.",
    }),
    POSTGRES_URL_NON_POOLING: v(postgresUrl(), {
        group: 'Database',
        scope: 'app',
        secret: true,
        description: "Direct or session connection URL; preferred over DATABASE_URL. Set by Vercel's Supabase and Neon integrations.",
    }),
    POSTGRES_URL: v(postgresUrl(), {
        group: 'Database',
        scope: 'app',
        secret: true,
        description: 'Connection URL, used last. Known transaction poolers are switched to a session connection automatically.',
    }),
    PGHOST: v(str('localhost'), {
        group: 'Database',
        scope: 'app',
        readme: true,
        active: true,
        description: 'Server host, when no URL is set.',
        example: 'localhost',
    }),
    PGPORT: v(int(5432, 1, 65535), {
        group: 'Database',
        scope: 'app',
        readme: true,
        active: true,
        description: 'Server port. The PostgreSQL started by docker-compose.yml is published on 5433.',
        example: '5432',
    }),
    PGUSER: v(str('postgres'), { group: 'Database', scope: 'app', readme: true, active: true, description: 'User name.', example: 'postgres' }),
    PGPASSWORD: v(secretText(), {
        group: 'Database',
        scope: 'app',
        readme: true,
        active: true,
        secret: true,
        description: 'Password.',
        example: 'your_password',
    }),
    PGDATABASE: v(str('catalogue_db'), {
        group: 'Database',
        scope: 'app',
        readme: true,
        active: true,
        description: 'Database name, when no URL is set.',
        example: 'catalogue_db',
    }),
    PGSSLMODE: v(
        oneOf(
            ['disable', 'allow', 'prefer', 'require', 'verify-ca', 'verify-full', 'no-verify'] as const,
            undefined,
            'on for Neon and Supabase, off otherwise'
        ),
        {
            group: 'Database',
            scope: 'app',
            readme: true,
            description: 'TLS mode when the URL has no sslmode. Every mode except disable and no-verify checks the certificate.',
        }
    ),
    PGSSLROOTCERT: v(str(), { group: 'Database', scope: 'app', description: 'File holding the CA certificate of a provider with a private CA.' }),
    DATABASE_CA_CERT: v(str(), {
        group: 'Database',
        scope: 'app',
        readme: true,
        description: 'The same CA certificate as PEM text (\\n escapes allowed), for platforms without files (Supabase, RDS, Aiven).',
    }),
    PGPOOL_MAX: v(int(undefined, 1, 200, '10 (3 on serverless platforms)'), {
        group: 'Database',
        scope: 'app',
        readme: true,
        description: 'Database connections per API process.',
    }),
    PG_CONNECT_TIMEOUT_MS: v(int(15_000, 1_000, 120_000), {
        group: 'Database',
        scope: 'app',
        description: 'How long to wait for a connection; hosted databases that scale to zero need a few seconds to wake.',
    }),
    PG_STATEMENT_TIMEOUT_MS: v(int(30_000, 1_000, 3_600_000), { group: 'Database', scope: 'app', description: 'Longest a single query may run.' }),
    DB_APP_ROLE: v(roleName('catalogue_app'), {
        group: 'Database',
        scope: 'app',
        description:
            'Role each API request runs as, so row-level security confines it to one operator (migration 023). Empty switches that off: diagnosis only, never in production.',
    }),

    // HTTP
    NODE_ENV: v(oneOf(['development', 'production', 'test'] as const, 'development'), {
        group: 'HTTP',
        scope: 'app',
        readme: true,
        description: 'production turns on the production safeguards (no open or dev sign-in, Secure cookies, HSTS, hidden /metrics).',
    }),
    PORT: v(int(3000, 1, 65535), { group: 'HTTP', scope: 'app', active: true, readme: true, description: 'HTTP port.', example: '3000' }),
    PUBLIC_BASE_URL: v(httpUrl(), {
        group: 'HTTP',
        scope: 'app',
        readme: true,
        description: 'Externally visible base URL for API href values and secure cookies. Derived from each request when unset.',
        example: 'https://catalogue.example.com',
    }),
    BASE_URL: v(httpUrl(), { group: 'HTTP', scope: 'app', description: 'Old name of PUBLIC_BASE_URL.', deprecated: 'use PUBLIC_BASE_URL' }),
    CORS_ORIGINS: v(origins(), {
        group: 'HTTP',
        scope: 'app',
        readme: true,
        description: 'Extra browser origins allowed to call the API. The bundled apps are same-origin and need none.',
        example: 'https://crm.example.com',
    }),
    TRUST_PROXY: v(trustProxy(), {
        group: 'HTTP',
        scope: 'app',
        readme: true,
        description: 'Proxies trusted to set X-Forwarded-* (client address, https): true, false, a hop count, or addresses and subnets.',
    }),
    LOG_LEVEL: v(oneOf(['debug', 'info', 'warn', 'error', 'silent'] as const, undefined, 'info (silent in tests)'), {
        group: 'HTTP',
        scope: 'app',
        readme: true,
        description: 'Lowest level written to the log.',
    }),

    // Authentication
    AUTH_MODE: v(oneOf(['dev', 'oidc', 'keys', 'demo', 'open'] as const, undefined, 'dev; keys when API_KEYS is set; required in production'), {
        group: 'Authentication',
        scope: 'app',
        active: true,
        readme: true,
        description:
            'How callers are identified. dev: "sign in as" a demo person (development). oidc: Microsoft Entra ID. keys: API keys only. demo: public read-only demo. open: no sign-in, x-tenant-id trusted (development, opt-in). docs/access-control.md.',
        example: 'dev',
    }),
    API_KEYS: v(apiKeys(), {
        group: 'Authentication',
        scope: 'app',
        secret: true,
        readme: true,
        description:
            'Development and tests only (refused in production): plain-text keys for local tools. Real integrations use keys created with npm run apikey:create, stored only as hashes.',
        example: 'change-me-admin-key-0001:17000000-0000-4000-a000-000000000000:admin;change-me-crm-key-00002:17000000-0000-4000-a000-000000000000:reader',
    }),
    ENTRA_TENANT_ID: v(str(), {
        group: 'Authentication',
        scope: 'app',
        description: 'Microsoft Entra tenant; sets OIDC_ISSUER to https://login.microsoftonline.com/<id>/v2.0. docs/entra-id-setup.md.',
        example: '00000000-0000-0000-0000-000000000000',
    }),
    OIDC_ISSUER: v(httpUrl(), { group: 'Authentication', scope: 'app', description: 'OpenID Connect issuer, instead of ENTRA_TENANT_ID.' }),
    OIDC_CLIENT_ID: v(str(), {
        group: 'Authentication',
        scope: 'app',
        description: 'Application (client) id of the app registration.',
        example: '00000000-0000-0000-0000-000000000000',
    }),
    OIDC_CLIENT_SECRET: v(secretText(), {
        group: 'Authentication',
        scope: 'app',
        secret: true,
        description: 'Client secret of the app registration.',
        example: 'from-the-entra-app-registration',
    }),
    OIDC_REDIRECT_URI: v(httpUrl(), {
        group: 'Authentication',
        scope: 'app',
        description: 'Where the provider sends people back; https in production.',
        example: 'http://localhost:3000/auth/callback',
    }),
    OIDC_SCOPES: v(str('openid profile email'), { group: 'Authentication', scope: 'app', description: 'Scopes requested at sign-in.' }),
    OIDC_PROVIDER_NAME: v(str('Microsoft'), { group: 'Authentication', scope: 'app', description: 'Name on the sign-in button.' }),
    SESSION_SECRET: v(secretText(32), {
        group: 'Authentication',
        scope: 'app',
        secret: true,
        description:
            'Signs the short-lived sign-in state cookie. Required with AUTH_MODE=oidc in production and on more than one instance; random per process otherwise.',
        example: 'at-least-32-random-characters-required-in-production',
    }),
    SESSION_IDLE_MINUTES: v(int(30, 1, 1440), { group: 'Authentication', scope: 'app', description: 'Console sessions end after this long without activity.' }),
    SESSION_ABSOLUTE_HOURS: v(int(12, 1, 720), { group: 'Authentication', scope: 'app', description: 'Console sessions end this long after sign-in.' }),
    FOUR_EYES_ON_RELEASE: v(bool(true), {
        group: 'Authentication',
        scope: 'app',
        readme: true,
        description: 'false lets someone who changed a version still release it. Approval always needs a second person.',
    }),

    // Public demo
    DEMO_TENANT_IDS: v(uuidList(SEED_TENANT_IDS, 'the three seeded demo operators'), {
        group: 'Public demo',
        scope: 'app',
        readme: true,
        description: 'Operators AUTH_MODE=demo serves; every other operator is refused. docs/deploy-vercel.md.',
        example: SEED_TENANT_IDS[0],
    }),

    // Operations
    METRICS_TOKEN: v(secretText(), {
        group: 'Operations',
        scope: 'app',
        secret: true,
        readme: true,
        description: 'Bearer token Prometheus sends to read /metrics. Without it /metrics is hidden in production. docs/operations.md.',
    }),
    RATE_LIMIT_PER_MINUTE: v(int(1200, 0, 1_000_000), {
        group: 'Operations',
        scope: 'app',
        description: 'API requests one client IP may make per minute (all APIs and sign-in together); 0 turns the limit off. Per server process.',
    }),
    RATE_LIMIT_QUOTE_PER_MINUTE: v(int(300, 0, 1_000_000), {
        group: 'Operations',
        scope: 'app',
        description: 'Price quotes (POST /api/internal/quote) one client IP may run per minute, on top of RATE_LIMIT_PER_MINUTE; 0 turns it off.',
    }),
    RATE_LIMIT_SIGNIN_PER_MINUTE: v(int(30, 0, 1_000_000), {
        group: 'Operations',
        scope: 'app',
        description: 'Sign-in attempts (/auth/login, /auth/callback, /auth/dev-login) one client IP may make per minute; 0 turns it off.',
    }),
    LOG_SLOW_QUERY_MS: v(int(500, 0, 600_000), {
        group: 'Operations',
        scope: 'app',
        description: 'Queries slower than this are logged as warnings and counted in /metrics.',
    }),

    // Scripts
    API_KEY: v(str(), {
        group: 'Scripts',
        scope: 'scripts',
        secret: true,
        description: 'npm run smoke: the API key to call with. Without it the smoke test sends SMOKE_TENANT_ID.',
    }),
    SMOKE_TENANT_ID: v(str(SEED_TENANT_IDS[1]), {
        group: 'Scripts',
        scope: 'scripts',
        description: 'npm run smoke: the operator to read when no API_KEY is set.',
    }),
    LOAD_BASE_URL: v(str('http://localhost:3000'), { group: 'Scripts', scope: 'scripts', description: 'npm run load-test: server to load (or --url).' }),
    LOAD_API_KEY: v(str(), { group: 'Scripts', scope: 'scripts', secret: true, description: 'npm run load-test: a reader API key (or --key).' }),
    LOAD_CONNECTIONS: v(str('25'), { group: 'Scripts', scope: 'scripts', description: 'npm run load-test: concurrent clients (or --connections).' }),
    LOAD_DURATION: v(str('20'), { group: 'Scripts', scope: 'scripts', description: 'npm run load-test: seconds per scenario (or --duration).' }),

    // Tests
    TEST_DATABASE_URL: v(postgresUrl(), {
        group: 'Tests',
        scope: 'tests',
        secret: true,
        description: 'npm test: the database the tests use; never the configured one.',
    }),
    PGDATABASE_TEST: v(str('catalogue_test'), {
        group: 'Tests',
        scope: 'tests',
        description: 'npm test: database name when TEST_DATABASE_URL is not set; created automatically.',
    }),

    // Set by the platform
    VERCEL: v(str(), {
        group: 'Set by the platform',
        scope: 'platform',
        description: 'Set by Vercel: smaller connection pools; trusts the Vercel edge as proxy.',
    }),
    AWS_LAMBDA_FUNCTION_NAME: v(str(), { group: 'Set by the platform', scope: 'platform', description: 'Set by AWS Lambda: smaller connection pools.' }),
    NETLIFY: v(str(), { group: 'Set by the platform', scope: 'platform', description: 'Set by Netlify: smaller connection pools.' }),
} as const;

export type VariableName = keyof typeof VARIABLES;
/** Parsed values. Only the `scope: 'app'` variables are present at runtime. */
export type AppSettings = { [K in VariableName]: z.output<(typeof VARIABLES)[K]['schema']> };

export const APP_VARIABLES = (Object.keys(VARIABLES) as VariableName[]).filter((k) => VARIABLES[k].scope === 'app');

/** One zod schema for the whole application configuration (each variable as a string from the environment). */
export const appSchema = z.object(Object.fromEntries(APP_VARIABLES.map((k) => [k, VARIABLES[k].schema])) as Record<string, z.ZodTypeAny>);
