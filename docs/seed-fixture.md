# Seed Fixture

`database/seeds/017_realistic_telecom_seed.sql` is the canonical demo and integration fixture. Load it with `npm run db:seed`. The Jest suites load it into `catalogue_test` automatically.

It creates three independent operators (tenants). They share no rows, which also demonstrates tenant isolation.

| Tenant | ID | Footprint |
|---|---|---|
| Africa Telecom | `17000000-0000-4000-a000-000000000000` | 12 African countries, IoT and consumer plans |
| India Telecom | `37000000-0000-4000-a000-000000000000` | India and all 22 telecom circles |
| Northwind Mobile | `27000000-0000-4000-a000-000000000000` | One US plan |

## Safety and idempotency

- Refuses to run unless the database is `catalogue_db`, `catalogue_test` or the rollback scratch database.
- Deletes only these three tenants' rows before inserting, so it can be re-run at any time. Changes made in the admin console to these tenants are reset. Released content is removed by deleting the whole catalogue, which the immutability guards allow.

## Africa Telecom

**Markets**: Africa (grouping only) › Nigeria (› Lagos), Kenya (› Nairobi), South Africa, Ghana, Uganda, Tanzania, Rwanda, Zambia, Egypt, Côte d'Ivoire, Cameroon, DR Congo. Each country has its own currency, IANA time zone and standard VAT rate. Cities have no prices or taxes of their own and inherit their country's.

**Africa Telecom Catalogue**

| Version | Status | Content |
|---|---|---|
| v1 | Released (published) | M2M Basic, M2M Premium, Static IP add-on, Prepaid Voice |
| v2 | Draft | M2M Basic re-priced, new M2M Unlimited |

| Scenario | Data |
|---|---|
| Per-offering pricing of a shared charge | M2M Basic 1299 NGN vs. M2M Premium 2499 NGN, both on `RC_M2M_MONTHLY` |
| Recurring + one-time charges | M2M Basic: monthly fee + activation, in every country |
| Percentage discount | M2M Premium: −10% launch discount in Nigeria → 2249.10 NGN net |
| City inherits country rate and VAT | Lagos and Nairobi have no rates of their own |
| Special-price precedence on M2M Basic / Nigeria | subscriber `SUB-NGA-001` 999 · account `ACC-CORP-01` 1150 · market override for Lagos 1199 · list 1299 |
| Market restriction | Static IP not sold in South Africa |
| Relationships | Static IP requires M2M Basic; M2M Basic upgrades to M2M Premium |
| Eligibility | M2M plans need `{"account_category": "CORPORATE"}` |

## India Telecom

**Markets**: India › four circle categories (TRAI classification, grouping only) › 22 telecom circles (licensed service areas), all INR and `Asia/Kolkata`.

| Category | Circles |
|---|---|
| Metro | Delhi, Mumbai, Kolkata |
| A | Andhra Pradesh, Gujarat, Karnataka, Maharashtra & Goa, Tamil Nadu |
| B | Haryana, Kerala, Madhya Pradesh, Punjab, Rajasthan, Uttar Pradesh (East), Uttar Pradesh (West), West Bengal |
| C | Assam, Bihar & Jharkhand, Himachal Pradesh, Jammu & Kashmir, North East, Odisha |

**India Mobility Catalogue**

| Version | Status | Content |
|---|---|---|
| v1 | Released (published) | Prepaid 28-day (₹299) and 84-day (₹719) packs, Postpaid 449, Family 999, Data booster 10 GB, International roaming 30 days |
| v2 | Draft | Tariff revision: 28-day pack ₹349, Postpaid 499 |

| Scenario | Data |
|---|---|
| National price inherited by every circle | Prices are set on India; circles use them unless they have their own |
| Circle-specific price | Postpaid rental ₹499 in the three metro circles, ₹449 elsewhere |
| Category-wide special price | 28-day pack ₹279 in every Category C circle (market special price on the category) |
| Negotiated prices | Postpaid: subscriber `SUB-IN-0001` ₹399, account `ACC-IN-CORP-01` ₹379 |
| Percentage discount | Family 999: −10% → ₹899.10 net |
| Tax | GST 18% on India applies in all 22 circles |
| Eligibility | Postpaid and roaming need `{"kyc_status": "VERIFIED"}` |
| Market restriction | International roaming not sold in Jammu & Kashmir |
| Relationships | Data booster requires the 28-day pack; upgrade paths 28 → 84 days and Postpaid 449 → Family 999 |

## Northwind Mobile

One released catalogue with one offering (Unlimited 5G, 65 USD/month).
