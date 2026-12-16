import crypto from 'crypto';
import request from 'supertest';
import { newTenant } from '../helpers';

/**
 * Permission enforcement (docs/access-control.md §8): every route declares a permission, a caller
 * without it is refused with 403 naming it, and a caller with it gets past the check.
 * Runs in AUTH_MODE=dev so callers are real people with real roles.
 */

let app: any;
let pool: any;
let internalRouter: any;
let PERMISSIONS: readonly string[];

const tenant = newTenant();
const runId = crypto.randomBytes(4).toString('hex');
const STANDARD_ROLES = ['viewer', 'product_manager', 'pricing_manager', 'approver', 'release_manager', 'finance', 'operator_admin'];
const sessions: Record<string, string> = {};
const rolePermissions: Record<string, string[]> = {};

const as = (role: string, method: string, path: string) =>
    (request(app) as any)[method](path).set('Cookie', sessions[role]).set('x-tenant-id', tenant).set('x-requested-with', 'catalogue');

async function personWithRoles(label: string, roleCodes: string[]): Promise<string> {
    const email = `${label}.${runId}@perm.test`;
    const user = await pool.query(`INSERT INTO app_user (idp_issuer, idp_subject, email) VALUES ('dev://local', $1, $2) RETURNING id`, [
        `perm-${label}-${runId}`,
        email,
    ]);
    for (const code of roleCodes) {
        await pool.query(`INSERT INTO user_role (tenant_id, user_id, role_id) SELECT $1, $2, id FROM role WHERE tenant_id = $1 AND code = $3`, [
            tenant,
            user.rows[0].id,
            code,
        ]);
    }
    const res = await request(app).post('/auth/dev-login').set('x-requested-with', 'catalogue').send({ email });
    expect(res.status).toBe(200);
    return ((res.headers['set-cookie'] as unknown as string[]).find((c) => c.startsWith('pc_session=')) || '').split(';')[0];
}

/** Every route of the internal API, with the permission it declares. */
function internalRoutes(): { method: string; path: string; permission: string }[] {
    return internalRouter.stack
        .filter((layer: any) => layer.route)
        .flatMap((layer: any) =>
            Object.keys(layer.route.methods).map((method) => ({ method, path: layer.route.path, permission: layer.route.stack[0].handle.permission }))
        );
}

/** A concrete URL for a route: fake ids, which is enough to test the permission check. */
const urlFor = (path: string) => '/api/internal' + path.replace(':code', 'XTS').replace(/:[a-zA-Z]+/g, () => crypto.randomUUID());
const bodyFor = (route: { path: string }) => (route.path === '/versions/:id/transition' ? { status: 'APPROVED' } : {});
const effectivePermission = (route: { path: string; permission: string }) => (route.path === '/versions/:id/transition' ? 'version.approve' : route.permission);

beforeAll(async () => {
    process.env.AUTH_MODE = 'dev';
    jest.isolateModules(() => {
        app = require('../../app').app;
        pool = require('../../db/pool').pool;
        internalRouter = require('../../api/internal/routes').internalRouter;
        PERMISSIONS = require('../../auth/permissions').PERMISSIONS;
    });
    process.env.AUTH_MODE = 'open';

    await pool.query('SELECT ensure_standard_roles($1)', [tenant]);
    await pool.query(`INSERT INTO role (tenant_id, code, name, is_standard) VALUES ($1, 'nothing', 'No permissions', FALSE)`, [tenant]);
    for (const role of STANDARD_ROLES) {
        sessions[role] = await personWithRoles(role, [role]);
        rolePermissions[role] = (await pool.query(`SELECT unnest(permissions) AS p FROM standard_roles() WHERE code = $1`, [role])).rows.map((r: any) => r.p);
    }
    sessions.nothing = await personWithRoles('nothing', ['nothing']);
}, 60000);

afterAll(() => pool.end());

describe('permission catalogue', () => {
    it('matches the permission table in the database', async () => {
        const db = (await pool.query('SELECT code FROM permission ORDER BY code')).rows.map((r: any) => r.code);
        expect([...PERMISSIONS].sort()).toEqual(db);
    });

    it('every internal route declares a permission that exists', () => {
        const routes = internalRoutes();
        expect(routes.length).toBeGreaterThan(70);
        for (const r of routes) {
            const declared = r.permission?.split('|') ?? [];
            expect({
                route: `${r.method} ${r.path}`,
                ok: declared.length > 0 && declared.every((p: string) => p === 'any' || PERMISSIONS.includes(p)),
            }).toEqual({
                route: `${r.method} ${r.path}`,
                ok: true,
            });
        }
        // Only the caller's own details are open to anyone signed in.
        expect(routes.filter((r) => r.permission === 'any').map((r) => r.path)).toEqual(['/me']);
    });
});

describe('deny by default', () => {
    it('a person whose role has no permissions is refused everywhere except /me', async () => {
        for (const route of internalRoutes()) {
            const res = await as('nothing', route.method, urlFor(route.path)).send(bodyFor(route));
            if (route.path === '/me') {
                expect(res.status).toBe(200);
                expect(res.body.permissions).toEqual([]);
            } else {
                expect({ route: `${route.method} ${route.path}`, status: res.status }).toEqual({ route: `${route.method} ${route.path}`, status: 403 });
            }
        }
        expect((await as('nothing', 'get', '/productCatalogManagement/v5/productOffering')).status).toBe(403);
        expect((await as('nothing', 'get', '/geographicSiteManagement/v5/geographicSite')).status).toBe(403);
    }, 60000);
});

describe('standard roles against every route', () => {
    it.each(STANDARD_ROLES)(
        '%s: allowed exactly where the role has the permission',
        async (role) => {
            const mismatches: string[] = [];
            for (const route of internalRoutes()) {
                if (route.path === '/me') continue;
                const needed = effectivePermission(route);
                const allowed = rolePermissions[role].includes(needed);
                const res = await as(role, route.method, urlFor(route.path)).send(bodyFor(route));
                const refused = res.status === 403 && res.body?.error?.details?.permission === needed;
                if (allowed === refused) mismatches.push(`${route.method.toUpperCase()} ${route.path} (${needed}): got ${res.status}`);
            }
            expect(mismatches).toEqual([]);
        },
        60000
    );

    it("reports the person's permissions on /me", async () => {
        const me = await as('pricing_manager', 'get', '/api/internal/me');
        expect(me.body).toMatchObject({ authMode: 'session', roles: ['pricing_manager'], role: 'admin' });
        expect([...me.body.permissions].sort()).toEqual(['catalogue.read', 'price.edit', 'quote.run', 'specialPrice.manage']);
    });

    it('names the missing permission in the refusal', async () => {
        const res = await as('pricing_manager', 'post', '/api/internal/offerings').send({});
        expect(res.status).toBe(403);
        expect(res.body.error).toEqual({
            code: 'FORBIDDEN',
            message: 'You do not have permission to edit offerings in this operator',
            details: { permission: 'offering.edit' },
        });
    });

    it('lifecycle changes need the permission for the target status', async () => {
        const v = crypto.randomUUID();
        const transition = (role: string, status: string) => as(role, 'post', `/api/internal/versions/${v}/transition`).send({ status });
        expect((await transition('approver', 'APPROVED')).status).not.toBe(403);
        expect((await transition('approver', 'RELEASED')).body.error.details).toEqual({ permission: 'version.release' });
        expect((await transition('release_manager', 'RELEASED')).status).not.toBe(403);
        expect((await transition('release_manager', 'RETIRED')).status).not.toBe(403);
        expect((await transition('release_manager', 'APPROVED')).body.error.details).toEqual({ permission: 'version.approve' });
        expect((await transition('product_manager', 'BOGUS')).status).toBe(403);
        expect((await transition('approver', 'BOGUS')).status).toBe(400);
    });
});

describe('TMF APIs', () => {
    const TMF = '/productCatalogManagement/v5';
    it('reads need catalogue.read; writes need the matching permission', async () => {
        expect((await as('viewer', 'get', `${TMF}/productOffering`)).status).toBe(200);
        expect((await as('viewer', 'get', '/geographicSiteManagement/v5/geographicSite')).status).toBe(200);
        expect((await as('pricing_manager', 'post', `${TMF}/productOffering`).send({})).status).toBe(403);
        expect((await as('product_manager', 'post', `${TMF}/productOffering`).send({})).status).toBe(400); // past the check
        expect((await as('finance', 'post', `${TMF}/productSpecification`).send({})).status).toBe(403);
        expect((await as('product_manager', 'post', `${TMF}/productSpecification`).send({})).status).not.toBe(403);
        expect((await as('operator_admin', 'delete', `${TMF}/productOffering/${crypto.randomUUID()}`)).status).toBe(403);
    });

    it('operations not in the permission table are not reachable', async () => {
        expect((await as('product_manager', 'post', `${TMF}/productOfferingPrice`).send({})).status).toBe(404);
        expect((await as('product_manager', 'delete', `${TMF}/catalog/${crypto.randomUUID()}`)).status).toBe(404);
        expect((await as('viewer', 'get', '/geographicSiteManagement/v5/somethingElse')).status).toBe(404);
    });
});
