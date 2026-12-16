import request from 'supertest';
import { app } from '../../app';
import { pool } from '../../db/pool';
import { newTenant } from '../helpers';

/** Operational metrics for Prometheus (docs/operations.md). */

afterAll(() => pool.end());

describe('/metrics', () => {
    it('reports requests by route pattern, database timings and pool use', async () => {
        const tenant = newTenant();
        await request(app).get('/api/internal/catalogues').set('x-tenant-id', tenant);
        await request(app).get(`/api/internal/versions/${newTenant()}`).set('x-tenant-id', tenant);
        const res = await request(app).get('/metrics');
        expect(res.status).toBe(200);
        expect(res.headers['content-type']).toMatch(/^text\/plain/);
        const text = res.text;
        expect(text).toContain('catalogue_http_requests_total{method="GET",route="/api/internal/catalogues",status="200"}');
        // The id is not in the label: one series per route, not per URL.
        expect(text).toContain('route="/api/internal/versions/:id",status="404"');
        expect(text).not.toMatch(/route="[^"]*[0-9a-f]{8}-[0-9a-f]{4}/);
        expect(text).toMatch(/catalogue_db_query_duration_seconds_count \d+/);
        expect(text).toMatch(/catalogue_db_pool_max_connections \d+/);
        expect(text).toContain('catalogue_database_up 1');
        expect(text).toMatch(/catalogue_event_loop_delay_p99_seconds [\d.e-]+/);
    });

    it('counts refused requests', async () => {
        await request(app).get('/api/internal/catalogues'); // no x-tenant-id: 400, not counted
        const text = (await request(app).get('/metrics')).text;
        expect(text).toContain('# TYPE catalogue_access_denied_total counter');
    });
});

describe('/metrics with a token', () => {
    let tokenApp: any;
    beforeAll(() => {
        process.env.METRICS_TOKEN = 'test-metrics-token-123';
        jest.isolateModules(() => {
            tokenApp = require('../../app').app;
        });
        delete process.env.METRICS_TOKEN;
    });

    it('refuses scrapes without the token', async () => {
        expect((await request(tokenApp).get('/metrics')).status).toBe(401);
        expect((await request(tokenApp).get('/metrics').set('Authorization', 'Bearer wrong')).status).toBe(401);
        expect((await request(tokenApp).get('/metrics').set('Authorization', 'Bearer test-metrics-token-123')).status).toBe(200);
    });
});
