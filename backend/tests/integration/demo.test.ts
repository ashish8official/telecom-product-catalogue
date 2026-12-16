import request from 'supertest';

/**
 * AUTH_MODE=demo: the public read-only demo (docs/deploy-vercel.md). Anyone may read the demo
 * operators' catalogues and run quotes; every write is refused, and so is any other operator.
 */

const INDIA = '37000000-0000-4000-a000-000000000000';
const NORTHWIND = '27000000-0000-4000-a000-000000000000';
const NOT_A_DEMO_OPERATOR = '99000000-0000-4000-a000-000000000000';
const TMF = '/productCatalogManagement/v5';

/** Loads a fresh app in demo mode (config is read once at module load), with its own pool. */
function demoApp(extraEnv: Record<string, string> = {}) {
    const env = { AUTH_MODE: 'demo', ...extraEnv };
    const previous = Object.fromEntries(Object.keys(env).map((k) => [k, process.env[k]]));
    Object.assign(process.env, env);
    let loaded: any;
    try {
        jest.isolateModules(() => {
            loaded = { app: require('../../app').app, pool: require('../../db/pool') };
        });
    } finally {
        for (const [key, value] of Object.entries(previous)) {
            if (value === undefined) delete process.env[key];
            else process.env[key] = value;
        }
    }
    return loaded as { app: any; pool: { closePool: () => Promise<void> } };
}

describe('AUTH_MODE=demo (public read-only demo)', () => {
    const { app, pool } = demoApp();
    const india = (req: request.Test) => req.set('x-tenant-id', INDIA);
    afterAll(() => pool.closePool());

    it('tells the UIs it is a read-only demo without sign-in or keys', async () => {
        const res = await request(app).get('/api/auth-mode');
        expect(res.body).toMatchObject({ mode: 'demo', readOnly: true, signIn: false, apiKeysRequired: false });
    });

    it('lets anyone read a demo operator over TMF620 and TMF674', async () => {
        const offerings = await india(request(app).get(`${TMF}/productOffering`));
        expect(offerings.status).toBe(200);
        expect(offerings.body.length).toBeGreaterThan(0);
        const prices = await india(
            request(app)
                .get(`${TMF}/productOfferingPrice`)
                .query({ 'productOffering.id': '37000000-0000-4000-a000-000000000070', marketId: '37000000-0000-4000-a000-000000000028' })
        );
        expect(prices.status).toBe(200);
        expect(prices.body.length).toBeGreaterThan(0);
        const sites = await india(request(app).get('/geographicSiteManagement/v5/geographicSite'));
        expect(sites.status).toBe(200);
    });

    it('runs quotes, which are read-only', async () => {
        const res = await india(request(app).post('/api/internal/quote')).send({
            offering_id: '37000000-0000-4000-a000-000000000073',
            market_id: '37000000-0000-4000-a000-000000000016',
            context: { kyc_status: 'VERIFIED' },
        });
        expect(res.status).toBe(200);
        expect(res.body.lines.length).toBeGreaterThan(0);
    });

    it('grants only reading and quoting', async () => {
        const res = await india(request(app).get('/api/internal/me'));
        expect(res.body).toMatchObject({ authMode: 'demo', role: 'reader', permissions: ['catalogue.read', 'quote.run'] });
        expect((await india(request(app).get('/api/internal/audit'))).status).toBe(403);
    });

    it('refuses every kind of write and changes nothing', async () => {
        const before = await india(request(app).get(`${TMF}/productSpecification`));
        const offeringId = before.body.length ? (await india(request(app).get(`${TMF}/productOffering`))).body[0].id : undefined;

        const attempts = [
            india(request(app).post(`${TMF}/productSpecification`)).send({ name: 'Demo vandalism' }),
            india(request(app).patch(`${TMF}/productOffering/${offeringId}`)).send({ name: 'Renamed' }),
            india(request(app).delete(`${TMF}/productOffering/${offeringId}`)),
            india(request(app).post('/api/internal/catalogues')).send({ name: 'Demo vandalism' }),
            india(request(app).put('/api/internal/currencies/INR')).send({ currency_name: 'Renamed rupee' }),
        ];
        for (const res of await Promise.all(attempts)) expect(res.status).toBe(403);

        const after = await india(request(app).get(`${TMF}/productSpecification`));
        expect(after.headers['x-total-count']).toBe(before.headers['x-total-count']);
    });

    it('serves only the demo operators', async () => {
        expect((await request(app).get(`${TMF}/productOffering`).set('x-tenant-id', NOT_A_DEMO_OPERATOR)).status).toBe(403);
        expect((await request(app).get(`${TMF}/productOffering`)).status).toBe(400);
        expect((await request(app).get(`${TMF}/productOffering`).set('x-tenant-id', NORTHWIND)).status).toBe(200);
    });
});

describe('AUTH_MODE=demo with DEMO_TENANT_IDS', () => {
    const { app, pool } = demoApp({ DEMO_TENANT_IDS: INDIA });
    afterAll(() => pool.closePool());

    it('serves only the listed operators', async () => {
        expect((await request(app).get(`${TMF}/productOffering`).set('x-tenant-id', INDIA)).status).toBe(200);
        expect((await request(app).get(`${TMF}/productOffering`).set('x-tenant-id', NORTHWIND)).status).toBe(403);
    });
});
