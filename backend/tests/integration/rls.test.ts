import http from 'http';
import { AddressInfo } from 'net';
import { app } from '../../app';
import { pool, runAsActor, withTransaction } from '../../db/pool';
import { newTenant } from '../helpers';

/**
 * Row-level security (migration 023): code running for one operator's request cannot read or
 * change another operator's rows, even with a query that forgets "WHERE tenant_id = …".
 */

const a = newTenant();
const b = newTenant();

beforeAll(async () => {
    await pool.query(`INSERT INTO catalogue (tenant_id, name) VALUES ($1, 'RLS A'), ($2, 'RLS B')`, [a, b]);
});

afterAll(() => pool.end());

const asOperator = async <T>(tenantId: string, fn: () => Promise<T>): Promise<T> => {
    const { result, done } = await runAsActor({ type: 'SYSTEM', label: 'rls test', tenantId }, fn);
    try {
        return await result;
    } finally {
        await done();
    }
};

describe('row-level security', () => {
    it('confines an unfiltered query to the request operator', async () => {
        const tenants = await asOperator(a, async () => (await pool.query(`SELECT DISTINCT tenant_id FROM catalogue`)).rows.map((r) => r.tenant_id));
        expect(tenants).toEqual([a]);
    });

    it('cannot change or plant rows in another operator', async () => {
        await asOperator(a, async () => {
            const res = await pool.query(`UPDATE catalogue SET name = 'hijacked' WHERE name = 'RLS B'`);
            expect(res.rowCount).toBe(0);
            await expect(withTransaction((tx) => tx.query(`INSERT INTO catalogue (tenant_id, name) VALUES ($1, 'planted')`, [b]))).rejects.toThrow(
                /row-level security/
            );
        });
        const names = (await pool.query(`SELECT name FROM catalogue WHERE tenant_id = $1`, [b])).rows.map((r) => r.name);
        expect(names).toEqual(['RLS B']);
    });

    it('returns connections to the pool without the role or operator', async () => {
        await asOperator(a, async () => undefined);
        const clients = await Promise.all(Array.from({ length: 3 }, () => pool.connect()));
        try {
            for (const c of clients) {
                const s = (await c.query(`SELECT current_user AS who, current_setting('app.tenant_id', true) AS tenant`)).rows[0];
                expect(s.who).not.toBe('catalogue_app');
                expect(s.tenant || '').toBe('');
            }
        } finally {
            clients.forEach((c) => c.release());
        }
    });

    it('returns the connection when a caller disconnects while waiting for one (load-test regression)', async () => {
        const server = http.createServer(app).listen(0);
        const port = (server.address() as AddressInfo).port;
        // Occupy every pool connection so the next request has to wait.
        const max = (pool as any).options.max as number;
        const held = await Promise.all(Array.from({ length: max }, () => pool.connect()));
        try {
            const req = http.get({ port, path: '/api/internal/catalogues', headers: { 'x-tenant-id': a } });
            req.on('error', () => undefined);
            await new Promise((r) => setTimeout(r, 200));
            req.destroy(); // the caller gives up while its request is still waiting
            await new Promise((r) => setTimeout(r, 100));
        } finally {
            held.forEach((c) => c.release());
        }
        const deadline = Date.now() + 5000;
        while (pool.idleCount < pool.totalCount && Date.now() < deadline) await new Promise((r) => setTimeout(r, 50));
        try {
            expect(pool.totalCount - pool.idleCount).toBe(0);
        } finally {
            await new Promise((r) => server.close(r));
        }
    }, 30000);
});
