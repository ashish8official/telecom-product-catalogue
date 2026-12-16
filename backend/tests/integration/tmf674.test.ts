import { closePool } from '../../db/pool';
import { as, INDIA, SEED, TMF } from '../helpers';

afterAll(closePool);

const SITES = '/geographicSiteManagement/v5/geographicSite';
const india = as(INDIA.tenant);

describe('TMF674 geographicSite', () => {
    it('lists every market of the tenant in tree order, including circles without their own prices', async () => {
        const res = await india.get(SITES);
        expect(res.status).toBe(200);
        expect(res.headers['x-total-count']).toBe('27');
        const names = res.body.map((s: any) => s.name);
        expect(names[0]).toBe('India');
        expect(names.indexOf('Category C circles')).toBeLessThan(names.indexOf('Bihar & Jharkhand'));
        const bihar = res.body.find((s: any) => s.code === 'BR');
        expect(bihar).toEqual({
            id: INDIA.markets.BR,
            href: expect.stringMatching(new RegExp(`${SITES}/${INDIA.markets.BR}$`)),
            '@type': 'GeographicSite',
            code: 'BR',
            name: 'Bihar & Jharkhand',
            status: 'active',
            siteRelationship: [
                { id: INDIA.markets.CAT_C, href: expect.stringContaining(INDIA.markets.CAT_C), relationshipType: 'isPartOf', '@type': 'SiteRelationship' },
            ],
        });
    });

    it('never exposes internal market fields', async () => {
        const text = JSON.stringify((await india.get(SITES)).body);
        for (const f of ['tenant_id', 'timezone', 'default_currency_code', 'is_pricing_market', 'market_type']) expect(text).not.toContain(f);
    });

    it('filters by parent and name, pages, and selects fields', async () => {
        const cat = await india.get(`${SITES}?siteRelationship.id=${INDIA.markets.CAT_C}`);
        expect(cat.body.map((s: any) => s.code)).toEqual(['AS', 'BR', 'HP', 'JK', 'NE', 'OR']);
        const byName = await india.get(`${SITES}?name=pradesh`);
        // Tree order: Category A, then B, then C circles.
        expect(byName.body.map((s: any) => s.name)).toEqual([
            'Andhra Pradesh',
            'Madhya Pradesh',
            'Uttar Pradesh (East)',
            'Uttar Pradesh (West)',
            'Himachal Pradesh',
        ]);
        const page = await india.get(`${SITES}?limit=5`);
        expect(page.status).toBe(206);
        expect(page.body).toHaveLength(5);
        const one = await india.get(`${SITES}/${INDIA.markets.DL}?fields=name`);
        expect(one.body).toEqual({ id: INDIA.markets.DL, href: expect.any(String), '@type': 'GeographicSite', name: 'Delhi' });
    });

    it('is tenant-isolated and uses the TMF error shape', async () => {
        const africa = await as(SEED.tenant).get(`${SITES}/${INDIA.markets.DL}`);
        expect(africa.status).toBe(404);
        expect(africa.body['@type']).toBe('Error');
        expect((await india.get(`${SITES}/not-a-uuid`)).status).toBe(400);
        expect((await as(SEED.tenant).get(SITES)).headers['x-total-count']).toBe('15');
    });

    it('is referenced from TMF620 prices', async () => {
        const prices = (await as(SEED.tenant).get(`${TMF}/productOfferingPrice?productOffering.id=${SEED.offerings.base}&marketId=${SEED.markets.NGA}`)).body;
        const place = prices[0].place[0];
        expect(place.href).toMatch(new RegExp(`${SITES}/${SEED.markets.NGA}$`));
        const site = await as(SEED.tenant).get(new URL(place.href).pathname);
        expect(site.body.name).toBe('Nigeria');
    });
});
