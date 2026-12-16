import { pool } from '../db/pool';

/** Columns that change on every write and say nothing about the business change. */
const NOISE = new Set(['created_at', 'updated_at', 'tenant_id']);

export interface AuditQuery {
    versionId?: string;
    offeringId?: string;
    entityType?: string;
    entityId?: string;
    actor?: string;
    action?: string;
    from?: Date;
    to?: Date;
    before?: number;
    limit: number;
}

export interface AuditItem {
    id: number;
    occurred_at: Date;
    actor_type: string;
    actor_label: string;
    action: string;
    entity_type: string | null;
    entity_id: string | null;
    catalogue_version_id: string | null;
    request_id: string | null;
    /** The row as it was after the change (or before it, for deletes), without bookkeeping columns. */
    record: Record<string, unknown> | null;
    /** For updates: the fields that changed. */
    changes: { field: string; before: unknown; after: unknown }[];
}

const clean = (row: Record<string, unknown> | null) =>
    row ? Object.fromEntries(Object.entries(row).filter(([k]) => !NOISE.has(k))) : null;

function diff(before: Record<string, unknown> | null, after: Record<string, unknown> | null) {
    if (!before || !after) return [];
    return Object.keys(after)
        .filter((k) => !NOISE.has(k) && JSON.stringify(before[k]) !== JSON.stringify(after[k]))
        .map((field) => ({ field, before: before[field], after: after[field] }));
}

/** Reads the audit log of one operator, newest first, with keyset paging on the event id. */
export async function listAudit(tenantId: string, q: AuditQuery): Promise<{ items: AuditItem[]; next: number | null }> {
    const where = ['a.tenant_id = $1'];
    const params: unknown[] = [tenantId];
    const add = (sql: string, value: unknown) => {
        params.push(value);
        where.push(sql.replace(/\?/g, `$${params.length}`));
    };
    if (q.versionId) add('a.catalogue_version_id = ?', q.versionId);
    if (q.offeringId) {
        // The offering itself, everything attached to it, and special prices on its prices.
        add(
            `(a.entity_id = ?
              OR COALESCE(a.after_json, a.before_json) ->> 'offering_id' = ?::text
              OR COALESCE(a.after_json, a.before_json) ->> 'product_offering_id' = ?::text
              OR COALESCE(a.after_json, a.before_json) ->> 'source_offering_id' = ?::text
              OR (a.entity_type = 'specialPrice' AND COALESCE(a.after_json, a.before_json) ->> 'offering_rate_id' IN
                    (SELECT r.id::text FROM offering_rate r WHERE r.tenant_id = a.tenant_id AND r.offering_id = ?)))`,
            q.offeringId
        );
    }
    if (q.entityType) add('a.entity_type = ?', q.entityType);
    if (q.entityId) add('a.entity_id = ?', q.entityId);
    if (q.actor) add(`a.actor_label ILIKE '%' || ? || '%'`, q.actor);
    if (q.action) add(`(a.action = ? OR a.action LIKE ? || '.%')`, q.action);
    if (q.from) add('a.occurred_at >= ?', q.from);
    if (q.to) add('a.occurred_at < ?', q.to);
    if (q.before) add('a.id < ?', q.before);
    params.push(q.limit + 1);
    const res = await pool.query(
        `SELECT a.id, a.occurred_at, a.actor_type, a.actor_label, a.action, a.entity_type, a.entity_id,
                a.catalogue_version_id, a.request_id, a.before_json, a.after_json
           FROM audit_event a
          WHERE ${where.join(' AND ')}
          ORDER BY a.id DESC
          LIMIT $${params.length}`,
        params
    );
    const rows = res.rows.slice(0, q.limit);
    return {
        items: rows.map((r) => ({
            id: Number(r.id),
            occurred_at: r.occurred_at,
            actor_type: r.actor_type,
            actor_label: r.actor_label,
            action: r.action,
            entity_type: r.entity_type,
            entity_id: r.entity_id,
            catalogue_version_id: r.catalogue_version_id,
            request_id: r.request_id,
            record: clean(r.after_json ?? r.before_json),
            changes: diff(r.before_json, r.after_json),
        })),
        next: res.rows.length > q.limit ? Number(rows[rows.length - 1].id) : null,
    };
}

/** People who changed a version's content: shown on the version page next to the four-eyes rule. */
export async function versionContributors(tenantId: string, versionId: string): Promise<{ actor_id: string; actor_label: string; changes: number }[]> {
    const res = await pool.query(
        `SELECT actor_id, max(actor_label) AS actor_label, count(*)::int AS changes
           FROM audit_event
          WHERE tenant_id = $1 AND catalogue_version_id = $2 AND actor_type = 'USER'
            AND action NOT IN ('version.approve', 'version.release', 'version.retire')
          GROUP BY actor_id ORDER BY max(occurred_at) DESC`,
        [tenantId, versionId]
    );
    return res.rows;
}
