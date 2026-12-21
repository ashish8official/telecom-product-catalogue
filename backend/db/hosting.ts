import type { Client } from 'pg';
import { config } from '../config';
import { loadMigrations } from './migrator';

/**
 * Hosted-PostgreSQL support for the database CLI (docs/hosted-postgres.md): letting the login user act
 * as the row-level-security role, and a readiness report (`npm run db:check`).
 */

type Log = (message: string) => void;

/** Roles through which hosted providers publish the public schema over HTTP (Supabase, Neon Data API). */
export const DATA_API_ROLES = ['anon', 'anonymous', 'authenticated'] as const;

/** The global tables without tenant_id, which row-level security therefore does not protect. */
const GLOBAL_TABLES = ['app_user', 'user_session', 'currency_master', 'permission', 'schema_migrations'];

async function canSetRole(client: Client, role: string): Promise<boolean> {
    try {
        await client.query(`SET ROLE "${role}"`);
        await client.query('RESET ROLE');
        return true;
    } catch (err: any) {
        if (err?.code === '42501') return false; // insufficient_privilege
        throw err;
    }
}

/**
 * Every API request switches to DB_APP_ROLE (default catalogue_app, created by migration 023). A
 * superuser always may. On hosted databases the login user is not a superuser, so it needs membership:
 * granted here when the user is allowed to grant it (the usual case, since it created the role),
 * otherwise the statement an administrator must run is printed.
 */
export async function ensureAppRoleAccess(client: Client, log: Log): Promise<'ok' | 'granted' | 'manual' | 'skipped'> {
    const role = config.db.appRole;
    if (!role) return 'skipped';
    const exists = await client.query('SELECT 1 FROM pg_roles WHERE rolname = $1', [role]);
    if (!exists.rowCount) return 'skipped'; // migration 023 not applied yet
    if (await canSetRole(client, role)) return 'ok';

    try {
        await client.query(`GRANT "${role}" TO CURRENT_USER`);
    } catch (err: any) {
        if (!['42501', '0LP01'].includes(err?.code)) throw err;
    }
    if (await canSetRole(client, role)) {
        log(`granted role ${role} to the current database user, so API requests can switch to it`);
        return 'granted';
    }
    const user = (await client.query('SELECT current_user AS u')).rows[0].u;
    log(`WARNING: database user ${user} cannot switch to role ${role}, so every API request would fail.`);
    log(`         Ask an administrator to run:  GRANT "${role}" TO "${user}";`);
    return 'manual';
}

interface CheckLine {
    ok: boolean | null; // null: information only
    label: string;
    detail: string;
}

/** A readiness report for the configured database. Read-only. Returns false when something must be fixed. */
export async function checkDatabase(client: Client, log: Log): Promise<boolean> {
    const c = config.db.connection;
    const lines: CheckLine[] = [];
    const add = (ok: boolean | null, label: string, detail: string) => lines.push({ ok, label, detail });

    add(null, 'connection', `${c.source ? `from ${c.source}` : 'from PGHOST/PGPORT/…'}: ${c.host}:${c.port}/${c.database} (${c.provider})`);
    for (const note of c.notes) add(null, 'adjusted', note);

    const tls = (await client.query(`SELECT ssl, version FROM pg_stat_ssl WHERE pid = pg_backend_pid()`).catch(() => ({ rows: [] as any[] }))).rows[0];
    const encrypted = tls ? Boolean(tls.ssl) : c.ssl !== false;
    const remote = c.provider !== 'local';
    add(
        encrypted || !remote ? true : false,
        'TLS',
        encrypted
            ? `encrypted${tls?.version ? ` (${tls.version})` : ''}, sslmode=${c.sslMode}`
            : `not encrypted (sslmode=${c.sslMode})${remote ? ': set sslmode=require' : ''}`
    );

    const info = (
        await client.query(
            `SELECT current_user AS u, current_setting('server_version') AS v, (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) AS su`
        )
    ).rows[0];
    add(null, 'server', `PostgreSQL ${info.v}, user ${info.u}${info.su ? ' (superuser)' : ''}`);

    // Read schema_migrations directly (migrationStatus would create it), so the check never writes.
    const tracked = (await client.query(`SELECT to_regclass('public.schema_migrations') IS NOT NULL AS t`)).rows[0].t;
    const applied = new Set<string>(tracked ? (await client.query('SELECT version FROM schema_migrations')).rows.map((r) => r.version) : []);
    const pending = loadMigrations()
        .filter((m) => !applied.has(m.version))
        .map((m) => m.version);
    add(pending.length === 0, 'migrations', pending.length ? `pending: ${pending.join(', ')} (run npm run db:migrate)` : `all ${applied.size} applied`);

    const role = config.db.appRole;
    if (role) {
        const exists = (await client.query('SELECT 1 FROM pg_roles WHERE rolname = $1', [role])).rowCount;
        const usable = exists ? await canSetRole(client, role) : false;
        add(
            usable,
            'app role',
            !exists
                ? `${role} does not exist yet (run npm run db:migrate)`
                : usable
                  ? `${info.u} can switch to ${role}`
                  : `${info.u} cannot switch to ${role}: run npm run db:migrate, or GRANT "${role}" TO "${info.u}"`
        );
    }

    const exposed = await client.query(
        `SELECT r.rolname, t.table_name
           FROM pg_roles r
           CROSS JOIN unnest($1::text[]) AS t(table_name)
          WHERE r.rolname = ANY($2::text[])
            AND to_regclass('public.' || t.table_name) IS NOT NULL
            AND (has_table_privilege(r.rolname, 'public.' || t.table_name, 'SELECT')
              OR has_table_privilege(r.rolname, 'public.' || t.table_name, 'INSERT'))`,
        [GLOBAL_TABLES, [...DATA_API_ROLES]]
    );
    const apiRoles = (await client.query('SELECT rolname FROM pg_roles WHERE rolname = ANY($1::text[])', [[...DATA_API_ROLES]])).rows.map((r) => r.rolname);
    if (apiRoles.length) {
        add(
            exposed.rowCount === 0,
            'data API',
            exposed.rowCount === 0
                ? `provider API roles (${apiRoles.join(', ')}) have no access to the catalogue tables`
                : `${[...new Set(exposed.rows.map((r) => r.rolname))].join(', ')} can reach ${[...new Set(exposed.rows.map((r) => r.table_name))].join(', ')} over the provider's HTTP API: run npm run db:migrate (migration 024)`
        );
    }

    const width = Math.max(...lines.map((l) => l.label.length));
    for (const l of lines) log(`${l.ok === null ? '   ' : l.ok ? 'ok ' : 'FIX'} ${l.label.padEnd(width)}  ${l.detail}`);
    return lines.every((l) => l.ok !== false);
}
