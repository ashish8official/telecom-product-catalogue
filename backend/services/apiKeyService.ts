import crypto from 'crypto';
import type { Db } from '../db/pool';
import { pool, withTransaction } from '../db/pool';
import { badRequest, conflict, notFound } from '../http/errors';
import { Actor, assertTenant, findRole, recordAudit } from './accessService';

/**
 * API keys for machine clients (CRM, order management, billing): docs/access-control.md §6.
 *
 *   - A key is shown once, when it is created. Only its SHA-256 hash is stored (api_client.key_hash),
 *     with a short prefix that identifies it in lists, logs and the audit trail.
 *   - Each key belongs to one operator and holds one of the operator's roles, so a key can be limited
 *     to exactly what its system needs (for example viewer: read and quote only).
 *   - Each key can be revoked or given an expiry on its own, without touching any other key.
 *
 * Creating and revoking keys is recorded in the audit trail; using a key is not (it would flood the
 * log), but the key's last use is kept on the key.
 */

/** "pc_live_" + 43 characters (32 random bytes, base64url). */
const KEY_PREFIX = 'pc_live_';
/** How much of the key is kept in clear to identify it: "pc_live_" + 8 characters. */
const SHOWN_PREFIX_LENGTH = KEY_PREFIX.length + 8;
/** last_used_at is refreshed at most this often per key, so reads do not turn into writes. */
const LAST_USED_RESOLUTION = '1 minute';

export const hashApiKey = (key: string): string => crypto.createHash('sha256').update(key).digest('hex');

export function generateApiKey(): { key: string; prefix: string; hash: string } {
    const key = KEY_PREFIX + crypto.randomBytes(32).toString('base64url');
    return { key, prefix: key.slice(0, SHOWN_PREFIX_LENGTH), hash: hashApiKey(key) };
}

export interface ApiKeyInfo {
    id: string;
    name: string;
    prefix: string;
    role: string;
    status: 'ACTIVE' | 'REVOKED';
    created_at: string;
    expires_at: string | null;
    last_used_at: string | null;
    revoked_at: string | null;
}

export interface AuthenticatedApiKey {
    id: string;
    tenantId: string;
    name: string;
    prefix: string;
    role: string;
    permissions: string[];
}

function cleanName(name: string): string {
    const n = String(name ?? '').trim();
    if (!n || n.length > 255) throw badRequest('The key name is required (at most 255 characters), for example "Salesforce CRM"');
    return n;
}

function checkExpiry(expiresAt: Date | null | undefined): Date | null {
    if (!expiresAt) return null;
    if (Number.isNaN(expiresAt.getTime())) throw badRequest('The expiry must be a date, for example 2027-06-30');
    if (expiresAt.getTime() <= Date.now()) throw badRequest('The expiry must be in the future');
    return expiresAt;
}

/** Creates a key. The returned `key` is the only time the full key is available. */
export async function createApiKey(input: {
    tenantId: string;
    name: string;
    roleCode: string;
    actor: Actor;
    expiresAt?: Date | null;
}): Promise<{ key: string; info: ApiKeyInfo }> {
    assertTenant(input.tenantId);
    const name = cleanName(input.name);
    const expiresAt = checkExpiry(input.expiresAt);
    return withTransaction(async (tx) => {
        const role = await findRole(tx, input.tenantId, input.roleCode);
        const taken = await tx.query('SELECT 1 FROM api_client WHERE tenant_id = $1 AND name = $2', [input.tenantId, name]);
        if (taken.rowCount) throw conflict(`This operator already has a key named "${name}"; revoke it or choose another name`);
        const { key, prefix, hash } = generateApiKey();
        const res = await tx.query(
            `INSERT INTO api_client (tenant_id, name, key_prefix, key_hash, role_id, created_by, expires_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7)
             RETURNING id, name, key_prefix AS prefix, status, created_at, expires_at, last_used_at, revoked_at`,
            [input.tenantId, name, prefix, hash, role.id, input.actor.type === 'USER' ? (input.actor.id ?? null) : null, expiresAt]
        );
        const info: ApiKeyInfo = { ...res.rows[0], role: role.code };
        await recordAudit(tx, {
            tenantId: input.tenantId,
            actor: input.actor,
            action: 'apiClient.create',
            entityType: 'api_client',
            entityId: info.id,
            // Never the key or its hash: the prefix is enough to identify it.
            after: { name, prefix, role: role.code, expires_at: expiresAt },
        });
        return { key, info };
    });
}

export async function listApiKeys(db: Db, tenantId: string): Promise<ApiKeyInfo[]> {
    assertTenant(tenantId);
    const res = await db.query(
        `SELECT c.id, c.name, c.key_prefix AS prefix, r.code AS role, c.status, c.created_at, c.expires_at, c.last_used_at, c.revoked_at
           FROM api_client c
           JOIN role r ON r.tenant_id = c.tenant_id AND r.id = c.role_id
          WHERE c.tenant_id = $1
          ORDER BY c.status, c.name`,
        [tenantId]
    );
    return res.rows;
}

/** Revokes a key, found by its id or its prefix. Revoking takes effect on the next request. */
export async function revokeApiKey(input: { tenantId: string; key: string; actor: Actor }): Promise<ApiKeyInfo> {
    assertTenant(input.tenantId);
    const ref = String(input.key ?? '').trim();
    if (!ref) throw badRequest('Name the key to revoke by its prefix (for example pc_live_ab12cd34) or id');
    return withTransaction(async (tx) => {
        const found = await tx.query(
            `SELECT c.id, c.name, c.key_prefix AS prefix, c.status, r.code AS role
               FROM api_client c JOIN role r ON r.tenant_id = c.tenant_id AND r.id = c.role_id
              WHERE c.tenant_id = $1 AND (c.key_prefix = $2 OR c.id::text = $2)
              FOR UPDATE OF c`,
            [input.tenantId, ref]
        );
        if (found.rowCount === 0) throw notFound(`API key ${ref}`);
        if (found.rowCount! > 1) throw conflict(`More than one key matches ${ref}; use its id`);
        const key = found.rows[0];
        if (key.status === 'REVOKED') throw conflict(`The key ${key.prefix} (${key.name}) is already revoked`);
        const res = await tx.query(
            `UPDATE api_client SET status = 'REVOKED', revoked_at = NOW(), updated_at = NOW()
              WHERE tenant_id = $1 AND id = $2
          RETURNING id, name, key_prefix AS prefix, status, created_at, expires_at, last_used_at, revoked_at`,
            [input.tenantId, key.id]
        );
        await recordAudit(tx, {
            tenantId: input.tenantId,
            actor: input.actor,
            action: 'apiClient.revoke',
            entityType: 'api_client',
            entityId: key.id,
            before: { name: key.name, prefix: key.prefix, role: key.role, status: 'ACTIVE' },
            after: { status: 'REVOKED' },
        });
        return { ...res.rows[0], role: key.role };
    });
}

/**
 * The active, unexpired key with this value, with its operator and permissions; null otherwise.
 * Runs before the operator is known, so on the server's own connection rather than a request's.
 */
export async function authenticateApiKey(presented: string): Promise<AuthenticatedApiKey | null> {
    // Keys we issue have a fixed shape; anything else cannot match, so skip the database.
    if (!presented.startsWith(KEY_PREFIX) || presented.length > 200) return null;
    const res = await pool.query(
        `SELECT c.id, c.tenant_id, c.name, c.key_prefix, r.code AS role,
                COALESCE(array_agg(rp.permission_code) FILTER (WHERE rp.permission_code IS NOT NULL), '{}') AS permissions
           FROM api_client c
           JOIN role r ON r.tenant_id = c.tenant_id AND r.id = c.role_id
           LEFT JOIN role_permission rp ON rp.tenant_id = r.tenant_id AND rp.role_id = r.id
          WHERE c.key_hash = $1 AND c.status = 'ACTIVE' AND (c.expires_at IS NULL OR c.expires_at > NOW())
          GROUP BY c.id, r.code`,
        [hashApiKey(presented)]
    );
    const row = res.rows[0];
    if (!row) return null;
    // Best effort: a failed bookkeeping write must not fail the request.
    pool.query(
        `UPDATE api_client SET last_used_at = NOW()
          WHERE id = $1 AND (last_used_at IS NULL OR last_used_at < NOW() - INTERVAL '${LAST_USED_RESOLUTION}')`,
        [row.id]
    ).catch(() => undefined);
    return { id: row.id, tenantId: row.tenant_id, name: row.name, prefix: row.key_prefix, role: row.role, permissions: row.permissions };
}
