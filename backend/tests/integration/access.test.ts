import { closePool, pool } from '../../db/pool';
import { grantRole, listAccess, revokeRole } from '../../services/accessService';
import { newTenant } from '../helpers';

afterAll(closePool);

const actor = { type: 'SYSTEM' as const, label: 'test' };

async function auditFor(tenantId: string) {
    const res = await pool.query(`SELECT action, actor_type, actor_label, after_json, before_json FROM audit_event WHERE tenant_id = $1 ORDER BY id`, [
        tenantId,
    ]);
    return res.rows;
}

describe('access control: role grants (phase 1)', () => {
    const tenant = newTenant();
    const other = newTenant();
    let userId: string;

    beforeAll(async () => {
        const res = await pool.query(
            `INSERT INTO app_user (idp_issuer, idp_subject, email, display_name)
             VALUES ('https://login.example.com', $1, $2, 'Asha') RETURNING id`,
            [`sub-${tenant}`, `asha.${tenant.slice(0, 8)}@example.com`]
        );
        userId = res.rows[0].id;
    });

    const asha = () => `Asha.${tenant.slice(0, 8)}@Example.com`;

    it('creates the standard roles for a new operator on first use', async () => {
        const r = await grantRole({ tenantId: tenant, email: asha(), roleCode: 'pricing_manager', actor });
        expect(r).toEqual({ status: 'GRANTED', pending: false, roleCode: 'pricing_manager' });
        const overview = await listAccess(pool, tenant);
        expect(overview.roles.map((x) => x.code)).toEqual([
            'approver',
            'finance',
            'operator_admin',
            'pricing_manager',
            'product_manager',
            'release_manager',
            'viewer',
        ]);
        expect(overview.roles.find((x) => x.code === 'pricing_manager')!.permissions).toEqual([
            'catalogue.read',
            'price.edit',
            'quote.run',
            'specialPrice.manage',
        ]);
    });

    it('links a grant to a signed-in person by email, case-insensitively, and is idempotent', async () => {
        expect((await grantRole({ tenantId: tenant, email: asha(), roleCode: 'pricing_manager', actor })).status).toBe('ALREADY_GRANTED');
        const rows = await pool.query('SELECT user_id, pending_email FROM user_role WHERE tenant_id = $1', [tenant]);
        expect(rows.rows).toEqual([{ user_id: userId, pending_email: null }]);
    });

    it('keeps a grant pending for someone who has not signed in yet', async () => {
        const r = await grantRole({ tenantId: tenant, email: 'new.hire@example.com', roleCode: 'viewer', actor });
        expect(r).toEqual({ status: 'GRANTED', pending: true, roleCode: 'viewer' });
        const members = (await listAccess(pool, tenant)).members;
        expect(members.find((m) => m.email === 'new.hire@example.com')).toMatchObject({ pending: true, roles: ['viewer'] });
    });

    it('records every grant and revoke in the audit log', async () => {
        expect(await revokeRole({ tenantId: tenant, email: 'new.hire@example.com', roleCode: 'viewer', actor })).toBe(true);
        expect(await revokeRole({ tenantId: tenant, email: 'new.hire@example.com', roleCode: 'viewer', actor })).toBe(false);
        const events = await auditFor(tenant);
        expect(events.map((e) => e.action)).toEqual(['access.grant', 'access.grant', 'access.revoke']);
        expect(events[0]).toMatchObject({ actor_type: 'SYSTEM', actor_label: 'test', after_json: { role: 'pricing_manager', pending: false } });
        expect(events[2].before_json).toEqual({ email: 'new.hire@example.com', role: 'viewer' });
        await expect(pool.query('DELETE FROM audit_event WHERE tenant_id = $1', [tenant])).rejects.toMatchObject({ code: 'AC001' });
    });

    it('rejects unknown roles, bad emails, bad operator ids and disabled people', async () => {
        await expect(grantRole({ tenantId: tenant, email: asha(), roleCode: 'superuser', actor })).rejects.toMatchObject({ status: 404 });
        await expect(grantRole({ tenantId: tenant, email: 'not-an-email', roleCode: 'viewer', actor })).rejects.toMatchObject({ status: 400 });
        await expect(grantRole({ tenantId: 'operator-1', email: asha(), roleCode: 'viewer', actor })).rejects.toMatchObject({ status: 400 });
        await pool.query(`UPDATE app_user SET status = 'DISABLED' WHERE id = $1`, [userId]);
        await expect(grantRole({ tenantId: tenant, email: asha(), roleCode: 'approver', actor })).rejects.toMatchObject({ status: 409 });
        await pool.query(`UPDATE app_user SET status = 'ACTIVE' WHERE id = $1`, [userId]);
    });

    it('keeps operators apart: roles in one operator are invisible in another', async () => {
        await grantRole({ tenantId: other, email: asha(), roleCode: 'viewer', actor });
        expect((await listAccess(pool, other)).members).toEqual([expect.objectContaining({ roles: ['viewer'] })]);
        expect((await listAccess(pool, tenant)).members.find((m) => m.email.startsWith('asha'))!.roles).toEqual(['pricing_manager']);
    });

    it('refuses to delete or rename a standard role', async () => {
        await expect(pool.query(`DELETE FROM role WHERE tenant_id = $1 AND code = 'viewer'`, [tenant])).rejects.toMatchObject({ code: 'AC001' });
        await expect(pool.query(`UPDATE role SET code = 'reader' WHERE tenant_id = $1 AND code = 'viewer'`, [tenant])).rejects.toMatchObject({ code: 'AC001' });
    });
});
