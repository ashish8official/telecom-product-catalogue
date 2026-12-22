import request from 'supertest';
import { closePool } from '../../db/pool';
import { editSchema, z } from '../../http/validate';
import { API, as, dropTenant, newTenant } from '../helpers';

/**
 * A PATCH changes only the fields it sends. Zod 4's .partial() still fills in .default() values, so before
 * editSchema() a PATCH that sent only a name reset the other fields to their create-time defaults: a charge's
 * order, combining rule and calculation, a product's status, and a market's type, pricing flag and status.
 */

afterAll(closePool);

describe('editSchema', () => {
    const create = z
        .object({ name: z.string(), priority: z.number().default(100), status: z.enum(['A', 'B']).default('A'), note: z.string().optional() })
        .strict();

    it('leaves out the fields that were not sent, defaults included', () => {
        expect(editSchema(create).parse({ name: 'x' })).toEqual({ name: 'x' });
        expect(editSchema(create).parse({})).toEqual({});
    });

    it('still validates and refuses unknown fields', () => {
        expect(editSchema(create).parse({ priority: 5, status: 'B' })).toEqual({ priority: 5, status: 'B' });
        expect(() => editSchema(create).parse({ priority: 'high' })).toThrow();
        expect(() => editSchema(create).parse({ colour: 'red' })).toThrow();
    });
});

describe('partial edits keep the fields they do not send', () => {
    const tenant = newTenant();
    const api = as(tenant);
    afterAll(() => dropTenant(tenant));

    const ok = (res: request.Response, status = 200) => {
        if (res.status !== status) throw new Error(`${(res as any).req.method} ${(res as any).req.path} -> ${res.status} ${JSON.stringify(res.body)}`);
        return res.body;
    };

    it('charge: renaming keeps order, combining, calculation and billing', async () => {
        const created = {
            charge_code: 'TOPUP_FEE',
            charge_name: 'Top-up fee',
            charge_priority: 5,
            stacking_rule: 'OVERRIDE',
            calculation_type: 'PERCENTAGE',
            charge_type: 'RECURRING',
            charge_period: 'MONTH',
        };
        const charge = ok(await api.post(`${API}/charge-specifications`, created), 201);
        const renamed = ok(await api.patch(`${API}/charge-specifications/${charge.id}`, { charge_name: 'Top-up fee (renamed)' }));
        expect(renamed).toMatchObject({ ...created, charge_name: 'Top-up fee (renamed)' });
    });

    it('product: renaming a retired product keeps it retired', async () => {
        const spec = ok(await api.post(`${API}/product-specifications`, { spec_code: 'OLD_PLAN', spec_name: 'Old plan', status: 'RETIRED' }), 201);
        const renamed = ok(await api.patch(`${API}/product-specifications/${spec.id}`, { spec_name: 'Old plan (renamed)' }));
        expect(renamed).toMatchObject({ spec_name: 'Old plan (renamed)', status: 'RETIRED' });
    });

    it('market: renaming keeps type, pricing flag and status', async () => {
        const market = ok(
            await api.post(`${API}/markets`, {
                market_code: 'NORDICS',
                market_name: 'Nordics',
                market_type: 'GROUP',
                is_pricing_market: false,
                status: 'DRAFT',
            }),
            201
        );
        const renamed = ok(await api.patch(`${API}/markets/${market.id}`, { market_name: 'Nordic countries' }));
        expect(renamed).toMatchObject({ market_name: 'Nordic countries', market_type: 'GROUP', is_pricing_market: false, status: 'DRAFT' });
    });

    it('an empty edit changes nothing', async () => {
        const charge = ok(
            await api.post(`${API}/charge-specifications`, { charge_code: 'SETUP', charge_name: 'Set-up', charge_priority: 7, calculation_type: 'PERCENTAGE' }),
            201
        );
        const after = ok(await api.patch(`${API}/charge-specifications/${charge.id}`, {}));
        expect(after).toMatchObject({ charge_priority: 7, calculation_type: 'PERCENTAGE', stacking_rule: 'ADDITIVE', charge_type: 'ONE_TIME' });
    });

    it('a field that is sent is still changed and validated', async () => {
        const charge = ok(await api.post(`${API}/charge-specifications`, { charge_code: 'ROAMING', charge_name: 'Roaming', charge_priority: 9 }), 201);
        expect(ok(await api.patch(`${API}/charge-specifications/${charge.id}`, { charge_priority: 3 })).charge_priority).toBe(3);
        expect((await api.patch(`${API}/charge-specifications/${charge.id}`, { charge_priority: -1 })).status).toBe(400);
        expect((await api.patch(`${API}/charge-specifications/${charge.id}`, { charge_code: 'RENAMED' })).status).toBe(400);
    });
});
