import crypto from 'crypto';
import http from 'http';
import express from 'express';
import request from 'supertest';
import { newTenant } from '../helpers';

/**
 * Sign-in with a simulated Microsoft Entra ID: a local OpenID Connect provider with its own RSA key.
 * The app under test runs the real flow: discovery, authorize redirect with PKCE, code exchange,
 * ID token verification, session cookie.
 */

const CLIENT_ID = 'catalogue-client-id';
const CLIENT_SECRET = 'catalogue-client-secret';
const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const otherKey = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey;

let issuer = '';
const codes = new Map<string, { claims: Record<string, unknown>; challenge: string; header?: Record<string, unknown>; key?: crypto.KeyObject }>();

function signJwt(header: Record<string, unknown>, claims: Record<string, unknown>, key: crypto.KeyObject = privateKey): string {
    const enc = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
    const data = `${enc(header)}.${enc(claims)}`;
    const sig = header.alg === 'none' ? '' : crypto.sign('RSA-SHA256', Buffer.from(data), key).toString('base64url');
    return `${data}.${sig}`;
}

const provider = express();
provider.use(express.urlencoded({ extended: false }));
provider.get('/tenant/v2.0/.well-known/openid-configuration', (_req, res) => {
    res.json({ issuer, authorization_endpoint: `${issuer}/authorize`, token_endpoint: `${issuer}/token`, jwks_uri: `${issuer}/keys` });
});
provider.get('/tenant/v2.0/keys', (_req, res) => {
    res.json({ keys: [{ ...publicKey.export({ format: 'jwk' }), kid: 'k1', use: 'sig', alg: 'RS256' }] });
});
provider.post('/tenant/v2.0/token', (req, res) => {
    const entry = codes.get(req.body.code);
    if (!entry || req.body.client_secret !== CLIENT_SECRET || req.body.client_id !== CLIENT_ID) {
        res.status(400).json({ error: 'invalid_grant' });
        return;
    }
    // PKCE: the verifier sent now must hash to the challenge sent at authorize time.
    const hashed = crypto.createHash('sha256').update(req.body.code_verifier).digest('base64url');
    if (hashed !== entry.challenge) {
        res.status(400).json({ error: 'invalid_grant', error_description: 'PKCE mismatch' });
        return;
    }
    codes.delete(req.body.code);
    res.json({ id_token: signJwt(entry.header ?? { alg: 'RS256', kid: 'k1', typ: 'JWT' }, entry.claims, entry.key), token_type: 'Bearer' });
});

let server: http.Server;
let app: any;
let pool: any;
let access: any;
const API_KEY = 'signin-suite-api-key-0001';

const tenant = newTenant();
const otherTenant = newTenant();
const runId = crypto.randomBytes(4).toString('hex');

beforeAll(async () => {
    await new Promise<void>((resolve) => {
        server = provider.listen(0, '127.0.0.1', () => resolve());
    });
    const port = (server.address() as any).port;
    issuer = `http://127.0.0.1:${port}/tenant/v2.0`;

    Object.assign(process.env, {
        AUTH_MODE: 'oidc',
        OIDC_ISSUER: issuer,
        OIDC_CLIENT_ID: CLIENT_ID,
        OIDC_CLIENT_SECRET: CLIENT_SECRET,
        OIDC_REDIRECT_URI: 'http://localhost:3000/auth/callback',
        API_KEYS: `${API_KEY}:${otherTenant}:reader`,
    });
    jest.isolateModules(() => {
        app = require('../../app').app;
        pool = require('../../db/pool').pool;
        access = require('../../services/accessService');
    });
    process.env.AUTH_MODE = 'open';
    for (const k of ['OIDC_ISSUER', 'OIDC_CLIENT_ID', 'OIDC_CLIENT_SECRET', 'OIDC_REDIRECT_URI', 'API_KEYS']) delete process.env[k];
});

afterAll(async () => {
    await pool.end();
    await new Promise((resolve) => server.close(resolve));
});

const cookieOf = (res: request.Response, name: string): string | undefined =>
    ((res.headers['set-cookie'] as unknown as string[]) || []).find((c) => c.startsWith(`${name}=`));
const cookiePair = (c: string | undefined) => (c ? c.split(';')[0] : '');

function baseClaims(overrides: Record<string, unknown> = {}) {
    const now = Math.floor(Date.now() / 1000);
    return {
        iss: issuer,
        aud: CLIENT_ID,
        iat: now,
        nbf: now,
        exp: now + 3600,
        oid: `oid-${runId}`,
        sub: 'pairwise-sub',
        preferred_username: `asha.${runId}@contoso.example`,
        name: 'Asha Rao',
        tid: 'tenant',
        ...overrides,
    };
}

/** Runs the whole browser flow; returns the callback response. */
async function signInWith(
    opts: {
        claims?: Record<string, unknown>;
        header?: Record<string, unknown>;
        key?: crypto.KeyObject;
        returnTo?: string;
        mutate?: (q: URLSearchParams) => void;
    } = {}
) {
    const login = await request(app).get(`/auth/login?returnTo=${encodeURIComponent(opts.returnTo ?? '/admin/#/catalogues')}`);
    expect(login.status).toBe(302);
    const authorize = new URL(login.headers.location);
    const code = crypto.randomBytes(8).toString('hex');
    codes.set(code, {
        claims: { ...baseClaims({ nonce: authorize.searchParams.get('nonce') }), ...(opts.claims ?? {}) },
        challenge: authorize.searchParams.get('code_challenge')!,
        header: opts.header,
        key: opts.key,
    });
    const query = new URLSearchParams({ code, state: authorize.searchParams.get('state')! });
    opts.mutate?.(query);
    return request(app)
        .get(`/auth/callback?${query}`)
        .set('Cookie', cookiePair(cookieOf(login, 'pc_signin')));
}

const email = () => `asha.${runId}@contoso.example`;
const actor = { type: 'SYSTEM', label: 'test' };

describe('sign-in with Microsoft Entra ID (simulated)', () => {
    it('reports the sign-in mode publicly', async () => {
        const res = await request(app).get('/auth/mode');
        expect(res.body).toEqual({ mode: 'oidc', apiKeysRequired: false, signIn: true, providerName: 'Microsoft', readOnly: false });
    });

    it('starts the authorization-code flow with PKCE, state and nonce, in a protected cookie', async () => {
        const res = await request(app).get('/auth/login');
        const url = new URL(res.headers.location);
        expect(url.origin + url.pathname).toBe(`${issuer}/authorize`);
        expect(Object.fromEntries(url.searchParams)).toMatchObject({
            client_id: CLIENT_ID,
            response_type: 'code',
            redirect_uri: 'http://localhost:3000/auth/callback',
            code_challenge_method: 'S256',
            scope: 'openid profile email',
        });
        for (const p of ['state', 'nonce', 'code_challenge']) expect((url.searchParams.get(p) || '').length).toBeGreaterThanOrEqual(32);
        const cookie = cookieOf(res, 'pc_signin')!;
        expect(cookie).toMatch(/HttpOnly/);
        expect(cookie).toMatch(/SameSite=Lax/);
        expect(cookie).not.toContain(url.searchParams.get('code_challenge')!); // the verifier, not the challenge, is kept
    });

    it('refuses a person nobody has given a role, and records it', async () => {
        const res = await signInWith();
        expect(res.headers.location).toBe('/admin/?signin=no_access');
        expect(cookieOf(res, 'pc_session')).toBeUndefined();
        const audit = await pool.query(`SELECT action, after_json FROM audit_event WHERE actor_label = $1 ORDER BY id DESC LIMIT 1`, [email()]);
        expect(audit.rows[0]).toEqual({ action: 'auth.signInDenied', after_json: { reason: 'NO_ACCESS' } });
        expect((await pool.query('SELECT 1 FROM app_user WHERE email = $1', [email()])).rowCount).toBe(0);
    });

    let session = '';

    it('signs in someone granted a role by email, links the grant and opens a session', async () => {
        await access.grantRole({ tenantId: tenant, email: email().toUpperCase(), roleCode: 'viewer', actor });
        const res = await signInWith({ returnTo: '/admin/#/markets' });
        expect(res.status).toBe(302);
        expect(res.headers.location).toBe('/admin/#/markets');
        const cookie = cookieOf(res, 'pc_session')!;
        expect(cookie).toMatch(/HttpOnly/);
        expect(cookie).toMatch(/SameSite=Lax/);
        session = cookiePair(cookie);

        const me = await request(app).get('/auth/me').set('Cookie', session);
        expect(me.body.user).toMatchObject({ email: email(), name: 'Asha Rao' });
        expect(me.body.operators).toEqual([
            expect.objectContaining({ tenantId: tenant, roles: ['viewer'], permissions: ['audit.read', 'catalogue.read', 'quote.run'] }),
        ]);

        const stored = await pool.query(
            `SELECT u.idp_issuer, u.idp_subject, ur.pending_email FROM app_user u JOIN user_role ur ON ur.user_id = u.id WHERE u.email = $1`,
            [email()]
        );
        // The stable Entra object id identifies the person; the grant is no longer pending.
        expect(stored.rows).toEqual([{ idp_issuer: issuer, idp_subject: `oid-${runId}`, pending_email: null }]);
        // Only a hash of the session id is stored.
        const raw = session.split('=')[1];
        expect((await pool.query('SELECT 1 FROM user_session WHERE id_hash = $1', [raw])).rowCount).toBe(0);
    });

    it('lets the person use only the operators they have a role in', async () => {
        const ok = await request(app).get('/api/internal/me').set('Cookie', session).set('x-tenant-id', tenant);
        expect(ok.status).toBe(200);
        expect(ok.body).toMatchObject({ authMode: 'session', role: 'reader', roles: ['viewer'], user: { email: email() } });
        expect((await request(app).get('/api/internal/me').set('Cookie', session).set('x-tenant-id', otherTenant)).status).toBe(403);
        expect((await request(app).get('/api/internal/me').set('Cookie', session)).status).toBe(400);
        expect((await request(app).get('/api/internal/me').set('x-tenant-id', tenant)).status).toBe(401);
        expect((await request(app).get('/productCatalogManagement/v5/productOffering').set('Cookie', session).set('x-tenant-id', tenant)).status).toBe(200);
    });

    it('blocks writes without the app header (CSRF) and writes by read-only roles; allows quotes', async () => {
        const noHeader = await request(app).post('/api/internal/catalogues').set('Cookie', session).set('x-tenant-id', tenant).send({ name: 'X' });
        expect(noHeader.status).toBe(403);
        expect(noHeader.body.error.message).toMatch(/catalogue application/);
        const viewerWrite = await request(app)
            .post('/api/internal/catalogues')
            .set('Cookie', session)
            .set('x-tenant-id', tenant)
            .set('x-requested-with', 'catalogue')
            .send({ name: 'X' });
        expect(viewerWrite.status).toBe(403);
        expect(viewerWrite.body.error).toMatchObject({ code: 'FORBIDDEN', details: { permission: 'catalogue.manage' } });
        const quote = await request(app)
            .post('/api/internal/quote')
            .set('Cookie', session)
            .set('x-tenant-id', tenant)
            .set('x-requested-with', 'catalogue')
            .send({});
        expect(quote.status).toBe(400); // allowed through; rejected only for the empty body
    });

    it('still accepts API keys for systems', async () => {
        const res = await request(app).get('/productCatalogManagement/v5/productOffering').set('x-api-key', API_KEY);
        expect(res.status).toBe(200);
    });

    it.each([
        ['a token signed with an unknown key', { key: otherKey }],
        ['a token for another application', { claims: { aud: 'someone-else' } }],
        ['a token from another issuer', { claims: { iss: 'https://login.microsoftonline.com/evil/v2.0' } }],
        ['an expired token', { claims: { exp: Math.floor(Date.now() / 1000) - 3600 } }],
        ['a token from another sign-in (nonce)', { claims: { nonce: 'replayed-nonce' } }],
        ['an unsigned token', { header: { alg: 'none', kid: 'k1' } }],
        ['an HMAC-signed token', { header: { alg: 'HS256', kid: 'k1' } }],
    ])('rejects %s', async (_name, opts) => {
        const res = await signInWith(opts as any);
        expect(res.headers.location).toBe('/admin/?signin=invalid_token');
        expect(cookieOf(res, 'pc_session')).toBeUndefined();
    });

    it('rejects a mismatched state, an expired attempt and a forged attempt cookie', async () => {
        const wrongState = await signInWith({ mutate: (q) => q.set('state', 'forged') });
        expect(wrongState.status).toBe(400);
        const noCookie = await request(app).get('/auth/callback?code=x&state=y');
        expect(noCookie.headers.location).toBe('/admin/?signin=expired');
        const login = await request(app).get('/auth/login');
        const forged = cookiePair(cookieOf(login, 'pc_signin')).replace(/\.[^.]+$/, '.forgedsignature');
        const res = await request(app)
            .get(`/auth/callback?code=x&state=${new URL(login.headers.location).searchParams.get('state')}`)
            .set('Cookie', forged);
        expect(res.headers.location).toBe('/admin/?signin=expired');
    });

    it('handles a cancelled sign-in and never redirects off-site', async () => {
        const cancelled = await signInWith({
            mutate: (q) => {
                q.delete('code');
                q.set('error', 'access_denied');
            },
        });
        expect(cancelled.headers.location).toBe('/admin/?signin=cancelled');
        const offsite = await signInWith({ returnTo: 'https://evil.example/' });
        expect(offsite.headers.location).toBe('/admin/');
        const protocolRelative = await signInWith({ returnTo: '//evil.example/admin/' });
        expect(protocolRelative.headers.location).toBe('/admin/');
    });

    it('ends idle sessions and sessions of disabled people', async () => {
        const res = await signInWith();
        const s = cookiePair(cookieOf(res, 'pc_session'));
        const hash = crypto.createHash('sha256').update(s.split('=')[1]).digest('hex');
        await pool.query(`UPDATE user_session SET last_seen_at = NOW() - INTERVAL '31 minutes' WHERE id_hash = $1`, [hash]);
        expect((await request(app).get('/auth/me').set('Cookie', s)).status).toBe(401);
        expect((await pool.query('SELECT 1 FROM user_session WHERE id_hash = $1', [hash])).rowCount).toBe(0);

        const again = cookiePair(cookieOf(await signInWith(), 'pc_session'));
        await pool.query(`UPDATE app_user SET status = 'DISABLED' WHERE email = $1`, [email()]);
        expect((await request(app).get('/auth/me').set('Cookie', again)).status).toBe(401);
        expect((await signInWith()).headers.location).toBe('/admin/?signin=disabled');
        await pool.query(`UPDATE app_user SET status = 'ACTIVE' WHERE email = $1`, [email()]);
    });

    it('signs out: the session is deleted and recorded', async () => {
        const s = cookiePair(cookieOf(await signInWith(), 'pc_session'));
        expect((await request(app).post('/auth/logout').set('Cookie', s)).status).toBe(403); // CSRF header missing
        const out = await request(app).post('/auth/logout').set('Cookie', s).set('x-requested-with', 'catalogue');
        expect(out.status).toBe(204);
        expect((await request(app).get('/auth/me').set('Cookie', s)).status).toBe(401);
        const last = await pool.query(`SELECT action FROM audit_event WHERE actor_label = $1 ORDER BY id DESC LIMIT 1`, [email()]);
        expect(last.rows[0].action).toBe('auth.signOut');
    });

    it('does not offer demo sign-in', async () => {
        expect((await request(app).get('/auth/dev-users')).status).toBe(404);
        expect((await request(app).post('/auth/dev-login').set('x-requested-with', 'catalogue').send({ email: 'admin@demo.local' })).status).toBe(404);
    });
});

describe('development "sign in as" (AUTH_MODE=dev)', () => {
    let devApp: any;
    let devPool: any;
    beforeAll(() => {
        process.env.AUTH_MODE = 'dev';
        jest.isolateModules(() => {
            devApp = require('../../app').app;
            devPool = require('../../db/pool').pool;
        });
        process.env.AUTH_MODE = 'open';
    });
    afterAll(() => devPool.end());

    it('lists the seeded demo people and signs in as one of them', async () => {
        const users = (await request(devApp).get('/auth/dev-users')).body;
        expect(users.map((u: any) => u.email)).toEqual(expect.arrayContaining(['admin@demo.local', 'pricing@demo.local', 'viewer@demo.local']));
        expect((await request(devApp).post('/auth/dev-login').send({ email: 'pricing@demo.local' })).status).toBe(403); // CSRF header
        const res = await request(devApp).post('/auth/dev-login').set('x-requested-with', 'catalogue').send({ email: 'pricing@demo.local' });
        expect(res.status).toBe(200);
        const s = cookiePair(cookieOf(res, 'pc_session'));
        const me = (await request(devApp).get('/auth/me').set('Cookie', s)).body;
        expect(me.operators.map((o: any) => o.label).sort()).toEqual(['Africa Telecom', 'India Mobility']);
        expect(me.operators.every((o: any) => o.roles.join() === 'pricing_manager')).toBe(true);
        expect((await request(devApp).get('/auth/login')).status).toBe(404);
    });
});

describe('configuration safety', () => {
    it.each(['open', 'dev'])('refuses AUTH_MODE=%s in production', (mode) => {
        Object.assign(process.env, { NODE_ENV: 'production', AUTH_MODE: mode });
        try {
            expect(() => jest.isolateModules(() => require('../../config'))).toThrow(/development only/);
        } finally {
            process.env.NODE_ENV = 'test';
            process.env.AUTH_MODE = 'open';
        }
    });

    it('refuses an incomplete Entra configuration', () => {
        process.env.AUTH_MODE = 'oidc';
        try {
            expect(() => jest.isolateModules(() => require('../../config'))).toThrow(/OIDC_CLIENT_ID/);
        } finally {
            process.env.AUTH_MODE = 'open';
        }
    });
});
