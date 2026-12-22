import type { PoolClient } from 'pg';
import { isUuid } from '../config';
import type { Db } from '../db/pool';
import { withTransaction } from '../db/pool';
import { badRequest, conflict, notFound } from '../http/errors';

/**
 * Access control, phase 1 (docs/access-control.md): role grants per operator and their audit trail.
 * Sign-in (phase 2) and permission checks (phase 3) build on these functions.
 */

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

export interface Actor {
    type: 'USER' | 'API_CLIENT' | 'SYSTEM';
    id?: string | null;
    label: string;
}

export interface GrantResult {
    status: 'GRANTED' | 'ALREADY_GRANTED';
    /** True when the person has not signed in yet: the grant waits for their first sign-in. */
    pending: boolean;
    roleCode: string;
}

function normaliseEmail(email: string): string {
    const e = String(email ?? '')
        .trim()
        .toLowerCase();
    if (!EMAIL_RE.test(e) || e.length > 320) throw badRequest(`"${email}" is not a valid email address`);
    return e;
}

export function assertTenant(tenantId: string): void {
    if (!isUuid(tenantId)) throw badRequest('The operator (tenant) id must be a UUID');
}

/** Appends one audit event inside the caller's transaction. */
export async function recordAudit(
    tx: Db,
    e: {
        tenantId: string | null;
        actor: Actor;
        action: string;
        entityType?: string;
        entityId?: string | null;
        before?: unknown;
        after?: unknown;
        requestId?: string;
    }
): Promise<void> {
    await tx.query(
        `INSERT INTO audit_event (tenant_id, actor_type, actor_id, actor_label, action, entity_type, entity_id, before_json, after_json, request_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        [
            e.tenantId,
            e.actor.type,
            e.actor.id ?? null,
            e.actor.label,
            e.action,
            e.entityType ?? null,
            e.entityId ?? null,
            e.before === undefined ? null : JSON.stringify(e.before),
            e.after === undefined ? null : JSON.stringify(e.after),
            e.requestId ?? null,
        ]
    );
}

export async function findRole(tx: Db, tenantId: string, roleCode: string) {
    await tx.query('SELECT ensure_standard_roles($1)', [tenantId]);
    const res = await tx.query('SELECT id, code, name FROM role WHERE tenant_id = $1 AND code = $2', [tenantId, roleCode]);
    if (!res.rows[0]) {
        const known = await tx.query('SELECT code FROM role WHERE tenant_id = $1 ORDER BY code', [tenantId]);
        throw notFound(`Role "${roleCode}" (known roles: ${known.rows.map((r) => r.code).join(', ')})`);
    }
    return res.rows[0] as { id: string; code: string; name: string };
}

/** The people with this email (one per sign-in provider). */
async function findUsers(tx: Db, email: string): Promise<{ id: string; status: string }[]> {
    const res = await tx.query('SELECT id, status FROM app_user WHERE email = $1 ORDER BY created_at', [email]);
    return res.rows;
}

/**
 * Grants a role in an operator to a person, by email. If they have not signed in yet, the grant is
 * kept as pending and is claimed on their first sign-in. Idempotent.
 */
export async function grantRole(
    input: { tenantId: string; email: string; roleCode: string; actor: Actor; expiresAt?: Date | null },
    db?: PoolClient
): Promise<GrantResult> {
    assertTenant(input.tenantId);
    const email = normaliseEmail(input.email);
    const run = async (tx: Db): Promise<GrantResult> => {
        const role = await findRole(tx, input.tenantId, input.roleCode);
        const users = await findUsers(tx, email);
        if (users.length > 1) {
            throw conflict(`${users.length} sign-in identities share ${email}; grant to a specific identity instead`);
        }
        const user = users[0];
        if (user && user.status !== 'ACTIVE') throw conflict(`${email} is disabled; enable the person before granting roles`);

        const inserted = await tx.query(
            user
                ? `INSERT INTO user_role (tenant_id, user_id, role_id, granted_by, expires_at)
                   VALUES ($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING RETURNING id`
                : `INSERT INTO user_role (tenant_id, pending_email, role_id, granted_by, expires_at)
                   VALUES ($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING RETURNING id`,
            [input.tenantId, user ? user.id : email, role.id, input.actor.type === 'USER' ? (input.actor.id ?? null) : null, input.expiresAt ?? null]
        );
        if (inserted.rowCount === 0) return { status: 'ALREADY_GRANTED', pending: !user, roleCode: role.code };

        await recordAudit(tx, {
            tenantId: input.tenantId,
            actor: input.actor,
            action: 'access.grant',
            entityType: 'user_role',
            entityId: inserted.rows[0].id,
            after: { email, role: role.code, pending: !user, expires_at: input.expiresAt ?? null },
        });
        return { status: 'GRANTED', pending: !user, roleCode: role.code };
    };
    return db ? run(db) : withTransaction(run);
}

/** Revokes a role from a person (signed in or pending). Returns false when they did not hold it. */
export async function revokeRole(input: { tenantId: string; email: string; roleCode: string; actor: Actor }): Promise<boolean> {
    assertTenant(input.tenantId);
    const email = normaliseEmail(input.email);
    return withTransaction(async (tx) => {
        const role = await findRole(tx, input.tenantId, input.roleCode);
        const removed = await tx.query(
            `DELETE FROM user_role ur
              WHERE ur.tenant_id = $1 AND ur.role_id = $2
                AND (ur.pending_email = $3 OR ur.user_id IN (SELECT id FROM app_user WHERE email = $3))
          RETURNING ur.id`,
            [input.tenantId, role.id, email]
        );
        if (removed.rowCount === 0) return false;
        for (const row of removed.rows) {
            await recordAudit(tx, {
                tenantId: input.tenantId,
                actor: input.actor,
                action: 'access.revoke',
                entityType: 'user_role',
                entityId: row.id,
                before: { email, role: role.code },
            });
        }
        return true;
    });
}

// ---- sign-in (phase 2) ----------------------------------------------------------------------------

/** The issuer used for the development "sign in as" demo users. Never accepted outside AUTH_MODE=dev. */
export const DEV_ISSUER = 'dev://local';

export type SignInOutcome =
    | { ok: true; userId: string; email: string; name: string | null; linkedGrants: number }
    | { ok: false; reason: 'NO_ACCESS' | 'DISABLED' | 'NO_EMAIL'; email: string | null };

/**
 * Resolves a verified identity to a person. A person is only created when someone has granted them
 * a role (by email) beforehand; on first sign-in those pending grants are attached to them.
 * Must run inside a transaction.
 */
export async function signIn(tx: Db, identity: { issuer: string; subject: string; email: string | null; name: string | null }): Promise<SignInOutcome> {
    const existing = await tx.query('SELECT id, email, status FROM app_user WHERE idp_issuer = $1 AND idp_subject = $2 FOR UPDATE', [
        identity.issuer,
        identity.subject,
    ]);
    let user = existing.rows[0] as { id: string; email: string; status: string } | undefined;
    const email = identity.email ?? user?.email ?? null;

    if (!user) {
        if (!email) return { ok: false, reason: 'NO_EMAIL', email: null };
        const pending = await tx.query('SELECT 1 FROM user_role WHERE pending_email = $1 LIMIT 1', [email]);
        if (!pending.rowCount) return { ok: false, reason: 'NO_ACCESS', email };
        const created = await tx.query(
            `INSERT INTO app_user (idp_issuer, idp_subject, email, display_name) VALUES ($1, $2, $3, $4) RETURNING id, email, status`,
            [identity.issuer, identity.subject, email, identity.name]
        );
        user = created.rows[0];
    }
    if (user!.status !== 'ACTIVE') return { ok: false, reason: 'DISABLED', email: user!.email };

    // Keep name and email current; attach grants made to this email before the first sign-in.
    await tx.query(`UPDATE app_user SET email = COALESCE($2, email), display_name = COALESCE($3, display_name), last_login_at = NOW() WHERE id = $1`, [
        user!.id,
        identity.email,
        identity.name,
    ]);
    const currentEmail = identity.email ?? user!.email;
    await tx.query(
        `DELETE FROM user_role p
          WHERE p.pending_email = $2
            AND EXISTS (SELECT 1 FROM user_role u WHERE u.user_id = $1 AND u.tenant_id = p.tenant_id AND u.role_id = p.role_id)`,
        [user!.id, currentEmail]
    );
    const linked = await tx.query(`UPDATE user_role SET user_id = $1, pending_email = NULL WHERE pending_email = $2`, [user!.id, currentEmail]);

    const active = await tx.query(`SELECT 1 FROM user_role WHERE user_id = $1 AND (expires_at IS NULL OR expires_at > NOW()) LIMIT 1`, [user!.id]);
    if (!active.rowCount) return { ok: false, reason: 'NO_ACCESS', email: currentEmail };
    return { ok: true, userId: user!.id, email: currentEmail, name: identity.name, linkedGrants: linked.rowCount ?? 0 };
}

export interface OperatorAccess {
    tenantId: string;
    label: string;
    roles: string[];
    permissions: string[];
}

const ACTIVE_GRANT = '(ur.expires_at IS NULL OR ur.expires_at > NOW())';

/** Every operator the person has an unexpired role in, with their roles and permissions there. */
export async function userOperators(db: Db, userId: string): Promise<OperatorAccess[]> {
    const res = await db.query(
        `SELECT ur.tenant_id,
                array_agg(DISTINCT r.code ORDER BY r.code) AS roles,
                COALESCE(array_agg(DISTINCT rp.permission_code ORDER BY rp.permission_code) FILTER (WHERE rp.permission_code IS NOT NULL), '{}') AS permissions,
                (SELECT c.name FROM catalogue c WHERE c.tenant_id = ur.tenant_id ORDER BY c.name LIMIT 1) AS catalogue_name
           FROM user_role ur
           JOIN role r ON r.tenant_id = ur.tenant_id AND r.id = ur.role_id
           LEFT JOIN role_permission rp ON rp.tenant_id = r.tenant_id AND rp.role_id = r.id
          WHERE ur.user_id = $1 AND ${ACTIVE_GRANT}
          GROUP BY ur.tenant_id
          ORDER BY catalogue_name NULLS LAST, ur.tenant_id`,
        [userId]
    );
    // There is no operator registry yet: an operator is labelled by its catalogue's name.
    return res.rows.map((r) => ({
        tenantId: r.tenant_id,
        label: r.catalogue_name ? String(r.catalogue_name).replace(/\s+catalogue$/i, '') : `Operator ${String(r.tenant_id).slice(0, 8)}`,
        roles: r.roles,
        permissions: r.permissions,
    }));
}

/** The person's roles and permissions in one operator, or null when they have none there. */
export async function operatorAccess(db: Db, userId: string, tenantId: string): Promise<{ roles: string[]; permissions: string[] } | null> {
    const res = await db.query(
        `SELECT array_agg(DISTINCT r.code) AS roles,
                COALESCE(array_agg(DISTINCT rp.permission_code) FILTER (WHERE rp.permission_code IS NOT NULL), '{}') AS permissions
           FROM user_role ur
           JOIN role r ON r.tenant_id = ur.tenant_id AND r.id = ur.role_id
           LEFT JOIN role_permission rp ON rp.tenant_id = r.tenant_id AND rp.role_id = r.id
          WHERE ur.user_id = $1 AND ur.tenant_id = $2 AND ${ACTIVE_GRANT}`,
        [userId, tenantId]
    );
    const row = res.rows[0];
    return row && row.roles ? { roles: row.roles, permissions: row.permissions } : null;
}

/** Demo people for the development "sign in as" screen. */
export async function devUsers(db: Db): Promise<{ email: string; name: string | null; summary: string }[]> {
    const res = await db.query(
        `SELECT u.email, u.display_name,
                string_agg(DISTINCT r.name, ', ' ORDER BY r.name) AS roles,
                count(DISTINCT ur.tenant_id)::int AS operators
           FROM app_user u
           JOIN user_role ur ON ur.user_id = u.id AND ${ACTIVE_GRANT}
           JOIN role r ON r.tenant_id = ur.tenant_id AND r.id = ur.role_id
          WHERE u.idp_issuer = $1 AND u.status = 'ACTIVE'
          GROUP BY u.id ORDER BY u.display_name, u.email`,
        [DEV_ISSUER]
    );
    return res.rows.map((r) => ({ email: r.email, name: r.display_name, summary: `${r.roles} · ${r.operators} operator${r.operators === 1 ? '' : 's'}` }));
}

export interface AccessOverview {
    roles: { code: string; name: string; isStandard: boolean; permissions: string[] }[];
    members: { email: string; displayName: string | null; roles: string[]; pending: boolean; expiresAt: Date | null }[];
}

/** Roles with their permissions, and who holds which role, for one operator. */
export async function listAccess(db: Db, tenantId: string): Promise<AccessOverview> {
    assertTenant(tenantId);
    const [roles, members] = await Promise.all([
        db.query(
            `SELECT r.code, r.name, r.is_standard,
                    COALESCE(array_agg(rp.permission_code ORDER BY rp.permission_code) FILTER (WHERE rp.permission_code IS NOT NULL), '{}') AS permissions
               FROM role r LEFT JOIN role_permission rp ON rp.tenant_id = r.tenant_id AND rp.role_id = r.id
              WHERE r.tenant_id = $1
              GROUP BY r.id ORDER BY r.is_standard DESC, r.code`,
            [tenantId]
        ),
        db.query(
            `SELECT COALESCE(u.email, ur.pending_email) AS email, u.display_name, ur.user_id IS NULL AS pending,
                    array_agg(r.code ORDER BY r.code) AS roles, min(ur.expires_at) AS expires_at
               FROM user_role ur
               JOIN role r ON r.tenant_id = ur.tenant_id AND r.id = ur.role_id
               LEFT JOIN app_user u ON u.id = ur.user_id
              WHERE ur.tenant_id = $1
              GROUP BY 1, 2, 3 ORDER BY 1`,
            [tenantId]
        ),
    ]);
    return {
        roles: roles.rows.map((r) => ({ code: r.code, name: r.name, isStandard: r.is_standard, permissions: r.permissions })),
        members: members.rows.map((m) => ({ email: m.email, displayName: m.display_name, roles: m.roles, pending: m.pending, expiresAt: m.expires_at })),
    };
}
