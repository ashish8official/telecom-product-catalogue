import { closePool, pool } from '../../db/pool';
import { quoteOffering } from '../../services/pricingService';
import { API, as, INDIA, SEED, TMF } from '../helpers';

afterAll(closePool);

const india = as(INDIA.tenant);
const M = INDIA.markets;
const kyc = { kyc_status: 'VERIFIED' };

describe('India tenant: 22 telecom circles', () => {
    it('has India, four circle categories and all 22 circles, in INR and IST', async () => {
        const markets: any[] = (await india.get(`${API}/markets`)).body;
        const circles = markets.filter((m) => m.market_type === 'REGION');
        expect(circles).toHaveLength(22);
        expect(circles.every((c) => c.default_currency_code === 'INR' && c.timezone === 'Asia/Kolkata' && c.is_pricing_market)).toBe(true);
        const byCategory = (code: string) => circles.filter((c) => c.parent_market_id === markets.find((m) => m.market_code === code).id).length;
        expect([byCategory('METRO'), byCategory('CAT_A'), byCategory('CAT_B'), byCategory('CAT_C')]).toEqual([3, 5, 8, 6]);
        expect(markets.find((m) => m.market_code === 'IN').parent_market_id).toBeNull();
    });

    it('is fully separate from the Africa tenant', async () => {
        const africaMarkets: any[] = (await as(SEED.tenant).get(`${API}/markets`)).body;
        expect(africaMarkets.some((m) => m.market_code === 'IN' || m.default_currency_code === 'INR')).toBe(false);
        expect(africaMarkets.filter((m) => m.market_type === 'COUNTRY')).toHaveLength(12);
        expect((await india.get(`${TMF}/productOffering/${SEED.offerings.base}`)).status).toBe(404);
        const catalogs = (await india.get(`${TMF}/catalog`)).body;
        expect(catalogs.map((c: any) => c.name)).toEqual(['India Mobility Catalogue']);
    });

    it('prices every circle from the national rate with GST inherited from India', async () => {
        const q = await quoteOffering(pool, { tenantId: INDIA.tenant, offeringId: INDIA.offerings.prepaid28, marketId: M.KA });
        expect(q.sellable).toBe(true);
        expect(q.lines[0]).toMatchObject({ rate_market_id: M.IN, net_amount: '299.000000', tax_amount: '53.820000', resolution_source: 'CATALOGUE_RATE' });
        expect(q.lines[0].taxes[0]).toMatchObject({ tax_name: 'GST', tax_rate: 18, fallback_level: 'PARENT_MARKET' });
    });

    it('charges metro circles their own postpaid rental', async () => {
        const metro = await quoteOffering(pool, { tenantId: INDIA.tenant, offeringId: INDIA.offerings.postpaid449, marketId: M.DL, context: kyc });
        const rental = metro.lines.find((l) => l.charge_code === 'RC_POSTPAID_RENTAL')!;
        expect(rental).toMatchObject({ rate_market_id: M.DL, net_amount: '499.000000' });
        const nonMetro = await quoteOffering(pool, { tenantId: INDIA.tenant, offeringId: INDIA.offerings.postpaid449, marketId: M.KA, context: kyc });
        expect(nonMetro.lines.find((l) => l.charge_code === 'RC_POSTPAID_RENTAL')!.net_amount).toBe('449.000000');
    });

    it('applies a Category C price to every circle in that category', async () => {
        const bihar = await quoteOffering(pool, { tenantId: INDIA.tenant, offeringId: INDIA.offerings.prepaid28, marketId: M.BR });
        expect(bihar.lines[0]).toMatchObject({ resolution_source: 'MARKET', net_amount: '279.000000', catalogue_amount: '299.000000' });
    });

    it('requires KYC for postpaid and blocks international roaming in Jammu & Kashmir', async () => {
        const noKyc = await quoteOffering(pool, {
            tenantId: INDIA.tenant,
            offeringId: INDIA.offerings.postpaid449,
            marketId: M.KA,
            context: { kyc_status: 'PENDING' },
        });
        expect(noKyc.sellable).toBe(false);
        expect(noKyc.policy.passed).toBe(false);
        const jk = await quoteOffering(pool, { tenantId: INDIA.tenant, offeringId: INDIA.offerings.roaming, marketId: M.JK, context: kyc });
        expect(jk.eligibility).toEqual({ allowed: false, decided_by_market_id: M.JK, reason: 'EXCLUDED' });
        const ka = await quoteOffering(pool, { tenantId: INDIA.tenant, offeringId: INDIA.offerings.roaming, marketId: M.KA, context: kyc });
        expect(ka.sellable).toBe(true);
    });

    it('applies the family discount and honours negotiated postpaid prices', async () => {
        const family = await quoteOffering(pool, { tenantId: INDIA.tenant, offeringId: INDIA.offerings.family, marketId: M.KA, context: kyc });
        const recurring = family.totals.find((t) => t.charge_type === 'RECURRING')!;
        expect(recurring).toMatchObject({ net: '899.100000', currency_code: 'INR' });
        const sub = await quoteOffering(pool, {
            tenantId: INDIA.tenant,
            offeringId: INDIA.offerings.postpaid449,
            marketId: M.KA,
            subscriberId: 'SUB-IN-0001',
            context: kyc,
        });
        expect(sub.lines.find((l) => l.charge_code === 'RC_POSTPAID_RENTAL')).toMatchObject({ resolution_source: 'SUBSCRIBER', net_amount: '399.000000' });
    });

    it('publishes v1 over TMF620 and keeps the v2 tariff revision in draft', async () => {
        const published = (await india.get(`${TMF}/productOffering`)).body;
        expect(published).toHaveLength(6);
        expect(published.every((o: any) => o.version === 'v1' && o.lifecycleStatus === 'Launched')).toBe(true);
        const prices = (await india.get(`${TMF}/productOfferingPrice?productOffering.id=${INDIA.offerings.prepaid28}&marketId=${M.BR}`)).body;
        expect(prices[0].price).toEqual({ unit: 'INR', value: 279 });
        expect(prices[0].recurringChargePeriodType).toBe('month');
    });
});
