import crypto from 'crypto';
import request from 'supertest';
import { newTenant } from '../helpers';

/**
 * Audit trail and four-eyes approval (docs/access-control.md §8–9), with real people and roles:
 * a product manager builds a version, a pricing manager prices it, and the approval and release
 * rules decide who may move it on. Runs in AUTH_MODE=dev.
 */

let app: any;
let pool: any;
const tenant = newTenant();
const runId = crypto.randomBytes(4).toString('hex');
const API = '/api/internal';
const cookies: Record<string, string> = {};
const userIds: Record<string, string> = {};

const as = (who: string, method: 'get' | 'post' | 'put' | 'patch' | 'delete', path: string) =>
    (request(app) as any)
        [method](API + path)
        .set('Cookie', cookies[who])
        .set('x-tenant-id', tenant)
        .set('x-requested-with', 'catalogue');

async function person(who: string, roles: string[]) {
    const email = `${who.toLowerCase()}.${runId}@audit.test`;
    const u = await pool.query(`INSERT INTO app_user (idp_issuer, idp_subject, email, display_name) VALUES ('dev://local', $1, $2, $3) RETURNING id`, [
        `audit-${who}-${runId}`,
        email,
        who,
    ]);
    userIds[who] = u.rows[0].id;
    for (const code of roles) {
        await pool.query(`INSERT INTO user_role (tenant_id, user_id, role_id) SELECT $1, $2, id FROM role WHERE tenant_id = $1 AND code = $3`, [
            tenant,
            u.rows[0].id,
            code,
        ]);
    }
    const res = await request(app).post('/auth/dev-login').set('x-requested-with', 'catalogue').send({ email });
    cookies[who] = ((res.headers['set-cookie'] as unknown as string[]).find((c) => c.startsWith('pc_session=')) || '').split(';')[0];
}

const ok = (res: request.Response, status = 200) => {
    if (res.status !== status) throw new Error(`expected ${status}, got ${res.status}: ${JSON.stringify(res.body)}`);
    return res.body;
};

const ids: Record<string, string> = {};

beforeAll(async () => {
    process.env.AUTH_MODE = 'dev';
    jest.isolateModules(() => {
        app = require('../../app').app;
        pool = require('../../db/pool').pool;
    });
    process.env.AUTH_MODE = 'open';
    await pool.query('SELECT ensure_standard_roles($1)', [tenant]);
    await person('admin', ['operator_admin']);
    await person('pm', ['product_manager']);
    await person('pmApprover', ['product_manager', 'approver']);
    await person('approver', ['approver']);
    await person('pricerReleaser', ['pricing_manager', 'release_manager']);
    await person('releaser', ['release_manager']);
    await person('viewer', ['viewer']);
    await person('pricer', ['pricing_manager']);

    // The product manager builds a draft; the admin adds the market it is priced in.
    ids.market = ok(
        await as('admin', 'post', '/markets').send({
            market_code: `A${runId}`.toUpperCase().slice(0, 10),
            market_name: 'Audit land',
            market_type: 'COUNTRY',
            timezone: 'Asia/Kolkata',
            default_currency_code: 'INR',
            is_pricing_market: true,
        }),
        201
    ).id;
    ids.spec = ok(await as('pm', 'post', '/product-specifications').send({ spec_code: 'AUDIT_SPEC', spec_name: 'Audit product' }), 201).id;
    ids.charge = ok(
        await as('pm', 'post', '/charge-specifications').send({
            charge_code: 'AUDIT_RC',
            charge_name: 'Audit rental',
            charge_priority: 10,
            charge_type: 'RECURRING',
            charge_period: 'MONTH',
            calculation_type: 'FLAT',
            stacking_rule: 'ADDITIVE',
        }),
        201
    ).id;
    ids.catalogue = ok(await as('pm', 'post', '/catalogues').send({ name: 'Audit catalogue' }), 201).id;
    ids.version = ok(await as('pm', 'post', '/versions').send({ catalogue_id: ids.catalogue, version: 'v1' }), 201).id;
    ids.offering = ok(
        await as('pm', 'post', '/offerings').send({ catalogue_version_id: ids.version, product_specification_id: ids.spec, offering_name: 'Audit plan' }),
        201
    ).id;
    ok(await as('pm', 'post', `/offerings/${ids.offering}/charges`).send({ charge_spec_id: ids.charge }), 201);
    ok(await as('pricerReleaser', 'put', `/offerings/${ids.offering}/rates`).send({ charge_spec_id: ids.charge, market_id: ids.market, amount: '199.00' }));
    ok(await as('pmApprover', 'patch', `/offerings/${ids.offering}`).send({ offering_name: 'Audit plan plus' }));
}, 60000);

afterAll(() => pool.end());

describe('audit trail', () => {
    it('records each change with the person, the version and the values', async () => {
        const log = ok(await as('viewer', 'get', `/audit?versionId=${ids.version}&limit=200`)).items;
        const summary = log.map((e: any) => `${e.action} by ${e.actor_label.split('.')[0]}`).reverse();
        expect(summary).toEqual([
            'version.create by pm',
            'offering.create by pm',
            'offeringCharge.create by pm',
            'offeringPrice.create by pricerreleaser',
            'offering.update by pmapprover',
        ]);
        const rename = log.find((e: any) => e.action === 'offering.update');
        expect(rename).toMatchObject({ actor_type: 'USER', entity_type: 'offering', entity_id: ids.offering, catalogue_version_id: ids.version });
        expect(rename.changes).toEqual([{ field: 'offering_name', before: 'Audit plan', after: 'Audit plan plus' }]);
        expect(rename.request_id).toEqual(expect.any(String));
        expect(rename.record).not.toHaveProperty('tenant_id');
    });

    it('records shared reference data outside any version', async () => {
        const specs = ok(await as('viewer', 'get', `/audit?entityType=productSpec&entityId=${ids.spec}`)).items;
        expect(specs).toEqual([expect.objectContaining({ action: 'productSpec.create', catalogue_version_id: null, actor_label: `pm.${runId}@audit.test` })]);
    });

    it("shows an offering's whole history, including its prices", async () => {
        const actions = ok(await as('viewer', 'get', `/audit?offeringId=${ids.offering}`)).items.map((e: any) => e.action);
        expect(actions).toEqual(['offering.update', 'offeringPrice.create', 'offeringCharge.create', 'offering.create']);
    });

    it('filters by person and action, and pages', async () => {
        const byPm = ok(await as('viewer', 'get', `/audit?actor=pm.${runId}&action=offering`)).items;
        expect(byPm.map((e: any) => e.action)).toEqual(['offering.create']);
        const page1 = ok(await as('viewer', 'get', `/audit?versionId=${ids.version}&limit=2`));
        expect(page1.items).toHaveLength(2);
        const page2 = ok(await as('viewer', 'get', `/audit?versionId=${ids.version}&limit=2&before=${page1.next}`));
        expect(page2.items[0].id).toBeLessThan(page1.items[1].id);
    });

    it('needs audit.read', async () => {
        const res = await as('pricer', 'get', '/audit');
        expect(res.status).toBe(403);
        expect(res.body.error.details).toEqual({ permission: 'audit.read' });
        expect(ok(await as('viewer', 'get', '/audit')).items.length).toBeGreaterThan(0);
    });

    it('lists who changed a version', async () => {
        const people = ok(await as('viewer', 'get', `/versions/${ids.version}/contributors`))
            .map((p: any) => p.actor_label.split('.')[0])
            .sort();
        expect(people).toEqual(['pm', 'pmapprover', 'pricerreleaser']);
    });

    it('records nothing when a change is refused', async () => {
        const before = ok(await as('viewer', 'get', `/audit?versionId=${ids.version}`)).items.length;
        expect((await as('pm', 'post', `/offerings/${ids.offering}/charges`).send({ charge_spec_id: ids.charge })).status).toBeGreaterThanOrEqual(400);
        expect(ok(await as('viewer', 'get', `/audit?versionId=${ids.version}`)).items.length).toBe(before);
    });
});

describe('four-eyes approval', () => {
    const transition = (who: string, status: string) => as(who, 'post', `/versions/${ids.version}/transition`).send({ status });

    it('refuses approval by someone who changed the version', async () => {
        const res = await transition('pmApprover', 'APPROVED');
        expect(res.status).toBe(403);
        expect(res.body.error).toMatchObject({ message: 'You changed version v1, so someone else must approve it', details: { rule: 'fourEyes' } });
        expect(ok(await as('viewer', 'get', `/versions/${ids.version}`)).status).toBe('DRAFT');
    });

    it('lets an approver who did not change it approve', async () => {
        expect(ok(await transition('approver', 'APPROVED')).status).toBe('APPROVED');
    });

    it('refuses release by someone who changed the version, allows it by someone else', async () => {
        const res = await transition('pricerReleaser', 'RELEASED');
        expect(res.status).toBe(403);
        expect(res.body.error.message).toBe('You changed version v1, so someone else must release it');
        expect(ok(await transition('releaser', 'RELEASED')).status).toBe('RELEASED');
    });

    it('records the lifecycle steps with who took them', async () => {
        const steps = ok(await as('viewer', 'get', `/audit?versionId=${ids.version}&action=version`))
            .items.filter((e: any) => e.action !== 'version.create')
            .map((e: any) => `${e.action} by ${e.actor_label.split('.')[0]}`);
        expect(steps).toEqual(['version.release by releaser', 'version.approve by approver']);
    });
});
