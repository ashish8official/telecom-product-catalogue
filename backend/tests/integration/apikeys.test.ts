import crypto from 'crypto';
import request from 'supertest';
import { closePool, pool } from '../../db/pool';
import { createApiKey, listApiKeys, revokeApiKey } from '../../services/apiKeyService';
import { newTenant, SEED, TMF } from '../helpers';

/**
 * Managed API keys (docs/access-control.md §6): stored only as hashes, one role each, revocable and
 * expirable one by one, attributed in the audit trail. The app runs in keys mode with no API_KEYS.
 */

const actor = { type: 'SYSTEM' as const, label: 'test' };
const sha256 = (v: string) => crypto.createHash('sha256').update(v).digest('hex');

function keysApp() {
    process.env.AUTH_MODE = 'keys'; // setupEnv defaults every suite to 'open'
    let loaded: any;
    jest.isolateModules(() => {
        loaded = { app: require('../../app').app, pool: require('../../db/pool') };
    });
    process.env.AUTH_MODE = 'open';
    return loaded;
}

describe('managed API keys', () => {
    const loaded = keysApp();
    const app = loaded.app;
    const tenant = SEED.tenant;
    const scratch = newTenant();
    const tag = crypto.randomUUID().slice(0, 8);
    let viewer: { key: string; info: any };
    let admin: { key: string; info: any };

    beforeAll(async () => {
        viewer = await createApiKey({ tenantId: tenant, name: `CRM ${tag}`, roleCode: 'viewer', actor });
        admin = await createApiKey({ tenantId: scratch, name: `Admin ${tag}`, roleCode: 'operator_admin', actor });
    });

    afterAll(async () => {
        await loaded.pool.closePool();
        await closePool();
    });

    it('shows the key once and stores only its hash and a short prefix', async () => {
        expect(viewer.key).toMatch(/^pc_live_[A-Za-z0-9_-]{43}$/);
        expect(viewer.info).toMatchObject({ prefix: viewer.key.slice(0, 16), role: 'viewer', status: 'ACTIVE' });
        const row = (await pool.query('SELECT * FROM api_client WHERE id = $1', [viewer.info.id])).rows[0];
        expect(row.key_hash).toBe(sha256(viewer.key));
        expect(JSON.stringify(row)).not.toContain(viewer.key);
        const listed = await listApiKeys(pool, tenant);
        expect(listed.find((k) => k.id === viewer.info.id)).toMatchObject({ name: `CRM ${tag}`, role: 'viewer' });
        expect(JSON.stringify(listed)).not.toContain(viewer.key);
    });

    it('authenticates with the key, which decides the operator', async () => {
        const res = await request(app).get(`${TMF}/productOffering`).set('x-api-key', viewer.key);
        expect(res.status).toBe(200);
        expect(res.body.length).toBeGreaterThan(0);
        const bearer = await request(app).get(`${TMF}/productOffering`).set('Authorization', `Bearer ${viewer.key}`);
        expect(bearer.status).toBe(200);
        const spoof = await request(app).get(`${TMF}/productOffering`).set('x-api-key', viewer.key).set('x-tenant-id', SEED.tenantB);
        expect(spoof.status).toBe(403);
    });

    it('limits the key to its role', async () => {
        const me = await request(app).get('/api/internal/me').set('x-api-key', viewer.key);
        expect(me.body).toMatchObject({ tenantId: tenant, role: 'reader', authMode: 'api-key' });
        expect(me.body.permissions).not.toContain('catalogue.manage');
        const write = await request(app).post('/api/internal/catalogues').set('x-api-key', viewer.key).send({ name: 'Not allowed' });
        expect(write.status).toBe(403);

        const allowed = await request(app)
            .post('/api/internal/catalogues')
            .set('x-api-key', admin.key)
            .send({ name: `Made by key ${tag}` });
        expect(allowed.status).toBe(201);
    });

    it('records writes against the key, by name and prefix, never the key itself', async () => {
        const res = await pool.query(
            `SELECT actor_type, actor_id, actor_label FROM audit_event WHERE tenant_id = $1 AND entity_type = 'catalogue' ORDER BY id DESC LIMIT 1`,
            [scratch]
        );
        expect(res.rows[0]).toEqual({
            actor_type: 'API_CLIENT',
            actor_id: admin.info.id,
            actor_label: `API key Admin ${tag} (${admin.info.prefix}, operator_admin)`,
        });
        const created = await pool.query(`SELECT after_json FROM audit_event WHERE action = 'apiClient.create' AND entity_id = $1`, [viewer.info.id]);
        expect(created.rows[0].after_json).toMatchObject({ prefix: viewer.info.prefix, role: 'viewer' });
        const all = JSON.stringify((await pool.query('SELECT * FROM audit_event WHERE tenant_id IN ($1, $2)', [tenant, scratch])).rows);
        expect(all).not.toContain(viewer.key);
        expect(all).not.toContain(admin.key);
        expect(all).not.toContain(sha256(admin.key));
    });

    it('notes when a key was last used', async () => {
        for (let i = 0; i < 20; i++) {
            const row = (await pool.query('SELECT last_used_at FROM api_client WHERE id = $1', [viewer.info.id])).rows[0];
            if (row.last_used_at) return;
            await new Promise((r) => setTimeout(r, 50));
        }
        throw new Error('last_used_at was never set');
    });

    it('refuses unknown, expired and revoked keys', async () => {
        expect((await request(app).get(`${TMF}/productOffering`)).status).toBe(401);
        expect(
            (
                await request(app)
                    .get(`${TMF}/productOffering`)
                    .set('x-api-key', 'pc_live_' + 'x'.repeat(43))
            ).status
        ).toBe(401);

        const expiring = await createApiKey({ tenantId: tenant, name: `Expiring ${tag}`, roleCode: 'viewer', actor });
        await pool.query(`UPDATE api_client SET expires_at = NOW() - INTERVAL '1 second' WHERE id = $1`, [expiring.info.id]);
        expect((await request(app).get(`${TMF}/productOffering`).set('x-api-key', expiring.key)).status).toBe(401);

        const revoked = await revokeApiKey({ tenantId: tenant, key: viewer.info.prefix, actor });
        expect(revoked).toMatchObject({ status: 'REVOKED', role: 'viewer' });
        const res = await request(app).get(`${TMF}/productOffering`).set('x-api-key', viewer.key);
        expect(res.status).toBe(401);
        const audit = await pool.query(`SELECT before_json, after_json FROM audit_event WHERE action = 'apiClient.revoke' AND entity_id = $1`, [
            viewer.info.id,
        ]);
        expect(audit.rows[0]).toMatchObject({ before_json: { prefix: viewer.info.prefix, status: 'ACTIVE' }, after_json: { status: 'REVOKED' } });
    });

    it('refuses a key that is revoked a second time, a duplicate name, a past expiry and an unknown role', async () => {
        await expect(revokeApiKey({ tenantId: tenant, key: viewer.info.prefix, actor })).rejects.toMatchObject({ status: 409 });
        await expect(createApiKey({ tenantId: scratch, name: `Admin ${tag}`, roleCode: 'viewer', actor })).rejects.toMatchObject({ status: 409 });
        await expect(
            createApiKey({ tenantId: scratch, name: `Past ${tag}`, roleCode: 'viewer', actor, expiresAt: new Date('2020-01-01') })
        ).rejects.toMatchObject({ status: 400 });
        await expect(createApiKey({ tenantId: scratch, name: `Role ${tag}`, roleCode: 'superuser', actor })).rejects.toMatchObject({ status: 404 });
        await expect(revokeApiKey({ tenantId: SEED.tenantB, key: admin.info.prefix, actor })).rejects.toMatchObject({ status: 404 });
    });
});
