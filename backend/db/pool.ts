import { AsyncLocalStorage } from 'async_hooks';
import { Pool, PoolClient, QueryResult, QueryResultRow } from 'pg';
import { config } from '../config';
import { logger } from '../http/logger';
import { metrics } from '../http/metrics';

/** Anything that can run a query: the shared pool or a transaction client. */
export interface Db {
    query<R extends QueryResultRow = any>(text: string, params?: any[]): Promise<QueryResult<R>>;
}

export const pool = new Pool(config.db.poolConfig);

/**
 * Who is acting, for the audit trail (migration 022). A write request runs all its queries on one
 * connection carrying these values as app.* settings, which the audit triggers record.
 */
export interface Actor {
    type: 'USER' | 'API_CLIENT' | 'SYSTEM';
    id?: string;
    label: string;
    tenantId: string;
    requestId?: string;
}

interface RequestConnection {
    client: PoolClient;
    /** The client as handed to request code: refuses queries once the request has ended. */
    guarded: PoolClient;
    depth: number; // open transactions on this connection, for nested withTransaction
    ended: boolean;
}

/** Thrown when code keeps querying after its request ended (usually: the caller disconnected). */
export class RequestEndedError extends Error {
    constructor() {
        super('The request has ended; its database connection was returned to the pool');
        this.name = 'RequestEndedError';
    }
}

const requestConnection = new AsyncLocalStorage<RequestConnection>();
const SETTINGS = ['actor_type', 'actor_id', 'actor_label', 'tenant_id', 'request_id'] as const;

// Queries made while serving an API request go to that request's connection.
const poolQuery = pool.query.bind(pool) as (...args: any[]) => any;
(pool as any).query = (...args: any[]) => {
    const conn = requestConnection.getStore();
    const started = process.hrtime.bigint();
    const result = conn ? (conn.guarded.query as any)(...args) : poolQuery(...args);
    if (result && typeof result.then === 'function') {
        const finish = (failed: boolean) => {
            const seconds = Number(process.hrtime.bigint() - started) / 1e9;
            const slow = seconds * 1000 >= config.slowQueryMs;
            metrics.dbQuery(seconds, failed, slow);
            if (slow) {
                // The statement text only: parameters may hold personal data.
                const sql = String(typeof args[0] === 'string' ? args[0] : (args[0]?.text ?? ''))
                    .replace(/\s+/g, ' ')
                    .trim()
                    .slice(0, 300);
                logger.warn('slow database query', { durationMs: Math.round(seconds * 1000), sql });
            }
        };
        result.then(
            () => finish(false),
            (err: unknown) => finish(!(err instanceof RequestEndedError))
        );
    }
    return result;
};

/**
 * Runs `fn` with one dedicated connection for one API request. The connection:
 *   - switches to the restricted database role (DB_APP_ROLE, default catalogue_app), so row-level
 *     security lets it see and change only the rows of `actor.tenantId` (migration 023);
 *   - records `actor` on every change it makes (audit triggers, migration 022).
 * Role and settings are reset before the connection goes back to the pool; if that fails the
 * connection is dropped, so it can never serve another request as the wrong operator.
 */
export async function runAsActor<T>(actor: Actor, fn: () => T): Promise<{ result: T; done: () => Promise<void> }> {
    const client = await pool.connect();
    const values: Record<(typeof SETTINGS)[number], string> = {
        actor_type: actor.type,
        actor_id: actor.id ?? '',
        actor_label: actor.label,
        tenant_id: actor.tenantId,
        request_id: actor.requestId ?? '',
    };
    try {
        await client.query(
            `SELECT ${SETTINGS.map((k, i) => `set_config('app.${k}', $${i + 1}, false)`).join(', ')}${
                config.db.appRole ? `, set_config('role', $${SETTINGS.length + 1}, false)` : ''
            }`,
            [...SETTINGS.map((k) => values[k]), ...(config.db.appRole ? [config.db.appRole] : [])]
        );
    } catch (err) {
        client.release(true);
        throw err;
    }
    const conn: RequestConnection = { client, guarded: client, depth: 0, ended: false };
    // Code still running after the response (e.g. the caller disconnected mid-request) must never
    // reach this connection once it serves another request, possibly for another operator.
    conn.guarded = new Proxy(client, {
        get(target, prop) {
            if (prop === 'query') {
                return (...args: any[]) => (conn.ended ? Promise.reject(new RequestEndedError()) : (target.query as any)(...args));
            }
            const value = (target as any)[prop];
            return typeof value === 'function' ? value.bind(target) : value;
        },
    });
    const done = async () => {
        if (conn.ended) return;
        conn.ended = true;
        if (conn.depth > 0) {
            // Ended inside an open transaction: drop the connection, which rolls the transaction back.
            client.release(true);
            return;
        }
        try {
            await client.query(`SELECT ${SETTINGS.map((k) => `set_config('app.${k}', '', false)`).join(', ')}, set_config('role', 'none', false)`);
            client.release();
        } catch {
            client.release(true);
        }
    };
    const result = requestConnection.run(conn, fn);
    return { result, done };
}

pool.on('error', (err) => {
    // An idle client failing must not crash the process; the pool replaces it.
    console.error(JSON.stringify({ level: 'error', msg: 'idle postgres client error', error: err.message }));
});

/**
 * Runs `fn` inside a single transaction. Commits when it resolves, rolls back when it throws.
 */
export async function withTransaction<T>(fn: (tx: PoolClient) => Promise<T>): Promise<T> {
    const conn = requestConnection.getStore();
    if (conn) {
        // Inside a write request: use its connection (so changes keep the actor); nest with savepoints.
        const savepoint = `sp_${conn.depth}`;
        const tx = conn.guarded;
        await tx.query(conn.depth === 0 ? 'BEGIN' : `SAVEPOINT ${savepoint}`);
        conn.depth++;
        try {
            const result = await fn(tx);
            conn.depth--;
            await tx.query(conn.depth === 0 ? 'COMMIT' : `RELEASE SAVEPOINT ${savepoint}`);
            return result;
        } catch (err) {
            conn.depth--;
            try {
                await tx.query(conn.depth === 0 ? 'ROLLBACK' : `ROLLBACK TO SAVEPOINT ${savepoint}`);
            } catch {
                /* the original error is the one worth reporting */
            }
            throw err;
        }
    }
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const result = await fn(client);
        await client.query('COMMIT');
        return result;
    } catch (err) {
        try {
            await client.query('ROLLBACK');
        } catch {
            /* the original error is the one worth reporting */
        }
        throw err;
    } finally {
        client.release();
    }
}

/**
 * Checks the API's database login against docs/operations.md §1 ("Database logins") and returns what is
 * wrong with it; logged at startup. The recommended login is not a superuser, inherits the request role
 * (DB_APP_ROLE) for table rights, and has BYPASSRLS for the lookups made before an operator is known
 * (sign-in, operator access, API keys). Requests switch to the request role, which does not bypass.
 */
export async function loginWarnings(db: Db = pool, production = config.isProduction): Promise<string[]> {
    const appRole = config.db.appRole;
    const { rows } = await db.query(
        `SELECT r.rolsuper AS superuser, r.rolbypassrls AS bypass,
                (SELECT pg_has_role(current_user, a.oid, 'USAGE') FROM pg_roles a WHERE a.rolname = $1) AS inherits_app
           FROM pg_roles r WHERE r.rolname = current_user`,
        [appRole || '']
    );
    const login = rows[0];
    if (!login) return [];
    if (login.superuser) {
        return production
            ? [
                  'The database login is a superuser: a bug or injected SQL could lift row-level security or change the schema. Use a separate API login (docs/operations.md §1).',
              ]
            : [];
    }
    const warnings: string[] = [];
    if (appRole && !login.inherits_app)
        warnings.push(`The database login does not inherit ${appRole}: requests cannot switch to it or read the tables (GRANT ${appRole} TO <login>).`);
    if (!login.bypass)
        warnings.push('The database login lacks BYPASSRLS: sign-in, operator access and API keys will find nothing (ALTER ROLE <login> BYPASSRLS).');
    return warnings;
}

export async function pingDatabase(): Promise<void> {
    await pool.query('SELECT 1');
}

export async function closePool(): Promise<void> {
    await pool.end();
}
