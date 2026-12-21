import fs from 'fs';

/**
 * Works out how to reach PostgreSQL from the environment, so the same build runs against a local
 * server, Neon, Supabase or any other hosted PostgreSQL without code changes (docs/hosted-postgres.md).
 *
 *  1. Connection string: the first of DATABASE_URL_UNPOOLED, POSTGRES_URL_NON_POOLING, DATABASE_URL,
 *     POSTGRES_URL. Direct-connection names come first: that is what Vercel's Neon and Supabase
 *     integrations call them. Without any, the PG* variables (PGHOST, PGPORT …) are used.
 *  2. Poolers: row-level security keeps the operator in session settings on the request's connection,
 *     which a transaction pooler would lose. Known ones are switched to their session equivalent
 *     (Neon "-pooler" host → direct host; Supabase port 6543 → session pooler 5432); a URL marked
 *     pgbouncer=true cannot be fixed and is refused.
 *  3. TLS: sslmode from the URL, else PGSSLMODE, else on for known hosted providers and off otherwise.
 *     Certificates are verified except with sslmode=no-verify. A private CA (Supabase, RDS, Aiven …)
 *     comes from DATABASE_CA_CERT (PEM text) or PGSSLROOTCERT / sslrootcert (a file).
 */

export type Provider = 'neon' | 'supabase' | 'local' | 'other';
export type TlsSettings = false | { rejectUnauthorized: boolean; ca?: string; servername?: string };

export interface ResolvedConnection {
    /** The environment variable the connection string came from; null when the PG* variables are used. */
    source: string | null;
    /** With TLS parameters removed: TLS is passed separately so a CA certificate can be added. */
    connectionString?: string;
    host: string;
    port: number;
    database: string;
    provider: Provider;
    sslMode: string;
    ssl: TlsSettings;
    /** Adjustments made, for the startup log. */
    notes: string[];
}

type Env = Record<string, string | undefined>;

export const URL_VARIABLES = ['DATABASE_URL_UNPOOLED', 'POSTGRES_URL_NON_POOLING', 'DATABASE_URL', 'POSTGRES_URL'] as const;
const TLS_PARAMS = ['sslmode', 'ssl', 'sslrootcert', 'sslcert', 'sslkey', 'sslnegotiation', 'uselibpqcompat'];
const SSL_MODES = ['disable', 'allow', 'prefer', 'require', 'verify-ca', 'verify-full', 'no-verify'];
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

export function detectProvider(host: string): Provider {
    const h = host.toLowerCase();
    if (h.endsWith('.neon.tech')) return 'neon';
    if (h.endsWith('.supabase.co') || h.endsWith('.supabase.com')) return 'supabase';
    if (LOCAL_HOSTS.has(h) || h.startsWith('/')) return 'local'; // a leading "/" is a Unix socket directory
    return 'other';
}

/** Rewrites a known transaction-pooler URL to its session equivalent; refuses one that cannot be fixed. */
function avoidTransactionPooler(url: URL, provider: Provider, notes: string[]): void {
    if (url.searchParams.get('pgbouncer') === 'true') {
        throw new Error(
            'The database URL is marked pgbouncer=true (a transaction pooler). Row-level security needs a session ' +
                'connection: use the direct or session-pooler URL (for example POSTGRES_URL_NON_POOLING).'
        );
    }
    if (provider === 'neon' && url.hostname.includes('-pooler.')) {
        const pooled = url.hostname;
        url.hostname = pooled.replace('-pooler.', '.');
        notes.push(`Neon pooled host ${pooled} replaced by the direct host ${url.hostname} (row-level security needs a session connection)`);
    }
    if (provider === 'supabase' && url.hostname.endsWith('.pooler.supabase.com') && url.port === '6543') {
        url.port = '5432';
        notes.push('Supabase transaction pooler (port 6543) replaced by its session pooler (port 5432); row-level security needs a session connection');
    }
}

function readCa(env: Env, rootCertFile: string | null): string | undefined {
    const inline = env.DATABASE_CA_CERT?.trim();
    if (inline) return inline.replace(/\\n/g, '\n');
    const file = rootCertFile || env.PGSSLROOTCERT;
    if (!file || file === 'system') return undefined;
    try {
        return fs.readFileSync(file, 'utf8');
    } catch {
        throw new Error(`Cannot read the database CA certificate file ${file} (sslrootcert / PGSSLROOTCERT)`);
    }
}

function tlsSettings(mode: string, ca: string | undefined, provider: Provider, host: string, notes: string[]): TlsSettings {
    if (mode === 'disable') {
        if (provider === 'neon' || provider === 'supabase') notes.push(`TLS is off for a ${provider} database: its traffic is not encrypted`);
        return false;
    }
    if (mode === 'no-verify') {
        notes.push('sslmode=no-verify: the database certificate is not checked; prefer DATABASE_CA_CERT');
        return { rejectUnauthorized: false };
    }
    // allow, prefer, require, verify-ca and verify-full: encrypted, certificate checked (as pg does).
    // SNI: Neon routes connections by server name.
    return { rejectUnauthorized: true, ...(ca ? { ca } : {}), ...(host && !LOCAL_HOSTS.has(host) && !host.startsWith('/') ? { servername: host } : {}) };
}

function sslModeOf(explicit: string | null | undefined, env: Env, provider: Provider): string {
    const raw = (explicit || env.PGSSLMODE || '').trim().toLowerCase();
    if (raw) {
        const mode = raw === 'true' ? 'require' : raw === 'false' ? 'disable' : raw;
        if (!SSL_MODES.includes(mode)) throw new Error(`sslmode "${raw}" is not supported; use ${SSL_MODES.join(', ')}`);
        return mode;
    }
    return provider === 'neon' || provider === 'supabase' ? 'verify-full' : 'disable';
}

/**
 * Resolves the connection. In tests (isTest) only TEST_DATABASE_URL or the PG* variables are used,
 * so tests can never reach a configured hosted database.
 */
export function resolveConnection(env: Env, opts: { isTest: boolean; defaultDatabase: string; defaultPort: number }): ResolvedConnection {
    const notes: string[] = [];
    const names = opts.isTest ? ['TEST_DATABASE_URL'] : [...URL_VARIABLES];
    const source = names.find((n) => env[n]?.trim()) ?? null;

    if (source) {
        let url: URL;
        try {
            url = new URL(env[source]!.trim());
        } catch {
            throw new Error(`${source} is not a valid connection URL`);
        }
        if (!/^postgres(ql)?:$/.test(url.protocol)) throw new Error(`${source} must start with postgres:// or postgresql://`);
        const provider = detectProvider(decodeURIComponent(url.hostname));
        avoidTransactionPooler(url, provider, notes);

        const explicitMode = url.searchParams.get('sslmode') ?? url.searchParams.get('ssl');
        const rootCert = url.searchParams.get('sslrootcert');
        const sslMode = sslModeOf(explicitMode, env, provider);
        const ssl = tlsSettings(sslMode, sslMode === 'disable' ? undefined : readCa(env, rootCert), provider, url.hostname, notes);
        for (const p of TLS_PARAMS) url.searchParams.delete(p);

        return {
            source,
            connectionString: url.toString(),
            host: url.hostname,
            port: Number(url.port || 5432),
            database: decodeURIComponent(url.pathname.replace(/^\//, '')) || opts.defaultDatabase,
            provider,
            sslMode,
            ssl,
            notes,
        };
    }

    const host = env.PGHOST || 'localhost';
    const provider = detectProvider(host);
    const sslMode = sslModeOf(null, env, provider);
    return {
        source: null,
        host,
        port: env.PGPORT ? Number.parseInt(env.PGPORT, 10) : opts.defaultPort,
        database: opts.defaultDatabase,
        provider,
        sslMode,
        ssl: tlsSettings(sslMode, sslMode === 'disable' ? undefined : readCa(env, null), provider, host, notes),
        notes,
    };
}

/** True on serverless platforms, where many short-lived instances each hold their own pool. */
export const isServerless = (env: Env) => Boolean(env.VERCEL || env.AWS_LAMBDA_FUNCTION_NAME || env.NETLIFY);
