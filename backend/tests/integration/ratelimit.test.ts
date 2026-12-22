import request from 'supertest';
import { TokenBucketLimiter } from '../../http/rateLimit';
import { SEED, TMF } from '../helpers';

/** Rate limits per client IP (http/rateLimit.ts), checked before authentication. */

function appWithLimits(limits: { api: number; quote: number; signin: number }) {
    const saved = { ...process.env };
    Object.assign(process.env, {
        RATE_LIMIT_PER_MINUTE: String(limits.api),
        RATE_LIMIT_QUOTE_PER_MINUTE: String(limits.quote),
        RATE_LIMIT_SIGNIN_PER_MINUTE: String(limits.signin),
        AUTH_MODE: 'dev',
    });
    let loaded: any;
    jest.isolateModules(() => {
        loaded = { app: require('../../app').app, pool: require('../../db/pool'), metrics: require('../../http/metrics').metrics };
    });
    for (const k of ['RATE_LIMIT_PER_MINUTE', 'RATE_LIMIT_QUOTE_PER_MINUTE', 'RATE_LIMIT_SIGNIN_PER_MINUTE', 'AUTH_MODE']) process.env[k] = saved[k];
    return loaded;
}

describe('token bucket', () => {
    it('allows a burst up to the limit, then refills at the per-minute rate', () => {
        const l = new TokenBucketLimiter('t', 60); // one per second
        const t0 = 1_000_000;
        for (let i = 0; i < 60; i++) expect(l.take('a', t0)).toBe(0);
        expect(l.take('a', t0)).toBe(1); // next token in one second
        expect(l.take('b', t0)).toBe(0); // other clients are unaffected
        expect(l.take('a', t0 + 1000)).toBe(0);
        expect(l.take('a', t0 + 1000)).toBeGreaterThanOrEqual(1);
    });

    it('is off at 0 and forgets idle clients', () => {
        const off = new TokenBucketLimiter('off', 0);
        for (let i = 0; i < 1000; i++) expect(off.take('a')).toBe(0);
        const l = new TokenBucketLimiter('t', 10);
        l.take('a', 0);
        l.take('b', 1000);
        l.take('c', 10 * 60_000); // sweeps buckets idle for more than two minutes
        expect(l.size).toBe(1);
    });
});

describe('rate limits on the API', () => {
    const { app, pool, metrics } = appWithLimits({ api: 5, quote: 2, signin: 1 });
    afterAll(async () => pool.closePool());

    it('answers 429 with Retry-After once a client is over the limit, before signing in', async () => {
        const statuses: number[] = [];
        for (let i = 0; i < 6; i++) statuses.push((await request(app).get(`${TMF}/productOffering`).set('x-tenant-id', SEED.tenant)).status);
        // dev mode: the first five are refused for lack of sign-in (401), the sixth by the limit
        expect(statuses).toEqual([401, 401, 401, 401, 401, 429]);
        const res = await request(app).get(`${TMF}/productOffering`);
        expect(res.status).toBe(429);
        expect(Number(res.headers['retry-after'])).toBeGreaterThanOrEqual(1);
        // TMF routes answer in the TMF error format
        expect(res.body).toMatchObject({ code: 'TOO_MANY_REQUESTS', status: '429' });
        const internal = await request(app).get('/api/internal/me');
        expect(internal.status).toBe(429);
        expect(internal.body.error).toMatchObject({ code: 'TOO_MANY_REQUESTS' });
    });

    it('never limits health, readiness or the static console', async () => {
        expect((await request(app).get('/health')).status).toBe(200);
        expect((await request(app).get('/admin/')).status).toBe(200);
    });

    it('counts refusals in the metrics', () => {
        const text = metrics.render({ totalCount: 0, idleCount: 0, waitingCount: 0, options: {} }, 1);
        expect(text).toMatch(/catalogue_rate_limited_total\{limit="api"\} [1-9]/);
    });
});

describe('separate limits for sign-in and quotes', () => {
    const { app, pool } = appWithLimits({ api: 1000, quote: 2, signin: 1 });
    afterAll(async () => pool.closePool());

    it('limits sign-in attempts more tightly than the rest of the API', async () => {
        const first = await request(app).post('/auth/dev-login').set('x-requested-with', 'catalogue').send({ email: 'nobody@example.com' });
        expect(first.status).not.toBe(429);
        const second = await request(app).post('/auth/dev-login').set('x-requested-with', 'catalogue').send({ email: 'nobody@example.com' });
        expect(second.status).toBe(429);
        expect((await request(app).get('/auth/mode')).status).toBe(200); // other auth routes keep the general limit
    });

    it('limits quotes on top of the general limit', async () => {
        const quote = () => request(app).post('/api/internal/quote').set('x-tenant-id', SEED.tenant).send({});
        expect((await quote()).status).not.toBe(429);
        expect((await quote()).status).not.toBe(429);
        expect((await quote()).status).toBe(429);
        expect((await request(app).get('/api/internal/me').set('x-tenant-id', SEED.tenant)).status).not.toBe(429);
    });
});
