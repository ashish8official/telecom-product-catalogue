import { BASE_PATH } from '../tmf620/adapter';
import { BASE_PATH_674 } from '../tmf674/routes';

/**
 * OpenAPI 3.1 description of the public integration surface: TMF620, TMF674 and the quote endpoint.
 * Served at /openapi.json and rendered by the interactive docs at /docs/. A test checks that every
 * TMF route in the routers is described here and that nothing here is missing from the routers.
 *
 * Documentation only: it describes the adapter layer's JSON, never internal tables.
 */

const DEMO = {
    india: '37000000-0000-4000-a000-000000000000',
    africa: '17000000-0000-4000-a000-000000000000',
    northwind: '27000000-0000-4000-a000-000000000000',
    offering: '37000000-0000-4000-a000-000000000070', // India: Unlimited 1.5 GB/day · 28 days
    familyOffering: '37000000-0000-4000-a000-000000000073', // India: Family 999
    bihar: '37000000-0000-4000-a000-000000000028', // India: Bihar & Jharkhand circle
    karnataka: '37000000-0000-4000-a000-000000000016',
    categoryC: '37000000-0000-4000-a000-000000000005', // India: Category C circles
};

const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });

/**
 * Shared parameters, inlined rather than $ref'd: tools ignore properties next to a $ref, and some
 * uses add `required` or an `example`.
 */
const PARAMS = {
    id: { name: 'id', in: 'path', required: true, description: 'Resource id', schema: { type: 'string', format: 'uuid' } },
    offset: { name: 'offset', in: 'query', description: 'Items to skip', schema: { type: 'integer', minimum: 0, default: 0 } },
    limit: { name: 'limit', in: 'query', description: 'Page size', schema: { type: 'integer', minimum: 1, maximum: 1000, default: 100 } },
    fields: {
        name: 'fields',
        in: 'query',
        description: 'Comma-separated attributes to keep (`id`, `href`, `@type` are always kept)',
        schema: { type: 'string' },
        example: 'name,lifecycleStatus',
    },
    effectiveAt: {
        name: 'effectiveAt',
        in: 'query',
        description: 'Point in time to resolve for (default: now)',
        schema: { type: 'string', format: 'date-time' },
    },
    marketId: { name: 'marketId', in: 'query', description: 'Market (GeographicSite id) to resolve prices for', schema: { type: 'string', format: 'uuid' } },
    subscriberId: { name: 'subscriberId', in: 'query', description: 'Subscriber, for subscriber special prices', schema: { type: 'string', maxLength: 255 } },
    accountId: { name: 'accountId', in: 'query', description: 'Account, for account special prices', schema: { type: 'string', maxLength: 255 } },
    catalogueVersion: {
        name: 'x-catalogue-version-id',
        in: 'header',
        description: 'Read (or write) this catalogue version instead of the published one',
        schema: { type: 'string', format: 'uuid' },
    },
} as const;
const param = (name: keyof typeof PARAMS): Record<string, unknown> => ({ ...PARAMS[name] });
const response = (name: string) => ({ $ref: `#/components/responses/${name}` });

const listResponses = (schema: string, description: string) => ({
    '200': {
        description: `${description} (all of them)`,
        headers: { 'X-Total-Count': { $ref: '#/components/headers/TotalCount' }, 'X-Result-Count': { $ref: '#/components/headers/ResultCount' } },
        content: { 'application/json': { schema: { type: 'array', items: ref(schema) } } },
    },
    '206': {
        description: `${description} (one page; more exist, see X-Total-Count)`,
        headers: { 'X-Total-Count': { $ref: '#/components/headers/TotalCount' }, 'X-Result-Count': { $ref: '#/components/headers/ResultCount' } },
        content: { 'application/json': { schema: { type: 'array', items: ref(schema) } } },
    },
    '400': response('BadRequest'),
    '401': response('Unauthorized'),
    '403': response('Forbidden'),
});

const itemResponses = (schema: string) => ({
    '200': { description: 'The resource', content: { 'application/json': { schema: ref(schema) } } },
    '400': response('BadRequest'),
    '401': response('Unauthorized'),
    '403': response('Forbidden'),
    '404': response('NotFound'),
});

const WRITE_NOTE = '**Write operation.** Refused with 403 on the public read-only demo.';

export function openApiDocument(version: string) {
    return {
        openapi: '3.1.0',
        info: {
            title: 'Telecom Product Catalogue API',
            version,
            summary: 'TM Forum TMF620 Product Catalog and TMF674 Geographic Site APIs, plus a full price quote.',
            description: [
                'A multi-tenant, multi-market product catalogue for telecom operators. External systems (CRM, order',
                'management, billing) use the **TMF620** and **TMF674** resources below; internal tables are never exposed.',
                '',
                '### Trying it out',
                '1. Choose **Authorize** and enter an operator id as `x-tenant-id` (the India operator is pre-filled on the demo).',
                '2. Open an operation, choose **Try it out**, then **Execute**.',
                '',
                '| Demo operator | x-tenant-id |',
                '|---|---|',
                `| India Telecom: 22 telecom circles, GST, KYC eligibility | \`${DEMO.india}\` |`,
                `| Africa Telecom: 12 countries, 12 currencies | \`${DEMO.africa}\` |`,
                `| Northwind Mobile: one US plan | \`${DEMO.northwind}\` |`,
                '',
                'The public demo is **read-only**: reads and quotes work, every write answers 403.',
                'A real deployment identifies callers with an API key (`x-api-key` or `Authorization: Bearer`), which decides the operator.',
                '',
                '### Conventions (TMF630)',
                '- Paging with `offset` and `limit` (at most 1000). `X-Total-Count` and `X-Result-Count` headers; `206 Partial Content` when more exist.',
                '- `?fields=name,lifecycleStatus` keeps only those attributes (`id`, `href` and `@type` are always kept).',
                '- Reads return the **published** catalogue version (released and in force). Send `x-catalogue-version-id` to read another version, such as a draft.',
                '- Errors use the TMF `Error` shape.',
                '',
                'Not certified by TM Forum. TM Forum names are used only to describe interoperability.',
            ].join('\n'),
            license: {
                name: 'Proprietary, source-available (see LICENSE)',
                url: 'https://github.com/ashish8official/telecom-product-catalogue/blob/main/LICENSE',
            },
        },
        externalDocs: { description: 'Source, architecture and TM Forum field mapping', url: 'https://github.com/ashish8official/telecom-product-catalogue' },
        servers: [{ url: '/', description: 'This deployment' }],
        security: [{ tenantHeader: [] }, { apiKey: [] }, { bearerKey: [] }],
        tags: [
            { name: 'ProductOffering', description: 'TMF620: what can be sold' },
            { name: 'ProductOfferingPrice', description: 'TMF620: prices resolved for a market, subscriber, account and date' },
            { name: 'ProductSpecification', description: 'TMF620: the product families offerings belong to' },
            { name: 'Catalog and Category', description: 'TMF620: catalogues and presentation categories' },
            { name: 'GeographicSite', description: 'TMF674: the markets prices apply to, with their hierarchy' },
            { name: 'Quote', description: 'Full price resolution for one offering in one market (internal API)' },
            { name: 'Health', description: 'Liveness and readiness' },
        ],
        paths: {
            // ---- TMF620 ProductOffering ----------------------------------------------------------------
            [`${BASE_PATH}/productOffering`]: {
                get: {
                    tags: ['ProductOffering'],
                    operationId: 'listProductOffering',
                    summary: 'List product offerings',
                    description: 'Offerings of the published catalogue version unless `x-catalogue-version-id` names another version.',
                    parameters: [
                        param('offset'),
                        param('limit'),
                        param('fields'),
                        {
                            name: 'name',
                            in: 'query',
                            description: 'Case-insensitive substring of the offering name',
                            schema: { type: 'string', maxLength: 255 },
                        },
                        {
                            name: 'productSpecification.id',
                            in: 'query',
                            description: 'Only offerings of this product specification',
                            schema: { type: 'string', format: 'uuid' },
                        },
                        param('effectiveAt'),
                        param('catalogueVersion'),
                    ],
                    responses: listResponses('ProductOffering', 'Product offerings'),
                },
                post: {
                    tags: ['ProductOffering'],
                    operationId: 'createProductOffering',
                    summary: 'Create a product offering in a draft version',
                    description: `${WRITE_NOTE} Needs permission \`offering.edit\` and a DRAFT version in \`x-catalogue-version-id\`.`,
                    parameters: [{ ...param('catalogueVersion'), required: true }],
                    requestBody: { required: true, content: { 'application/json': { schema: ref('ProductOffering_Create') } } },
                    responses: {
                        '201': {
                            description: 'Created',
                            headers: { Location: { schema: { type: 'string' } } },
                            content: { 'application/json': { schema: ref('ProductOffering') } },
                        },
                        '400': response('BadRequest'),
                        '403': response('Forbidden'),
                        '409': response('Conflict'),
                    },
                },
            },
            [`${BASE_PATH}/productOffering/{id}`]: {
                parameters: [{ ...param('id'), example: DEMO.offering }],
                get: {
                    tags: ['ProductOffering'],
                    operationId: 'retrieveProductOffering',
                    summary: 'Retrieve a product offering',
                    parameters: [param('fields')],
                    responses: itemResponses('ProductOffering'),
                },
                patch: {
                    tags: ['ProductOffering'],
                    operationId: 'patchProductOffering',
                    summary: 'Update a product offering in a draft version',
                    description: `${WRITE_NOTE} Needs permission \`offering.edit\`; the offering's version must be DRAFT.`,
                    parameters: [param('catalogueVersion')],
                    requestBody: {
                        required: true,
                        content: {
                            'application/merge-patch+json': { schema: ref('ProductOffering_Update') },
                            'application/json': { schema: ref('ProductOffering_Update') },
                        },
                    },
                    responses: { ...itemResponses('ProductOffering'), '409': response('Conflict') },
                },
                delete: {
                    tags: ['ProductOffering'],
                    operationId: 'deleteProductOffering',
                    summary: 'Delete a product offering from a draft version',
                    description: `${WRITE_NOTE} Needs permission \`offering.edit\`.`,
                    responses: { '204': { description: 'Deleted' }, '403': response('Forbidden'), '404': response('NotFound'), '409': response('Conflict') },
                },
            },

            // ---- TMF620 ProductOfferingPrice ------------------------------------------------------------
            [`${BASE_PATH}/productOfferingPrice`]: {
                get: {
                    tags: ['ProductOfferingPrice'],
                    operationId: 'listProductOfferingPrice',
                    summary: 'List prices, resolved for a market and customer',
                    description: [
                        "With `marketId`, each charge returns the price that applies in that market: its own, or the nearest parent market's.",
                        'Special prices are applied in the order subscriber › account › market (nearest first) › catalogue; `priceResolution.source` says which one won.',
                        `Example: \`productOffering.id=${DEMO.offering}\` in \`marketId=${DEMO.bihar}\` (Bihar & Jharkhand) inherits India's price plus the Category C special price.`,
                    ].join(' '),
                    parameters: [
                        param('offset'),
                        param('limit'),
                        param('fields'),
                        {
                            name: 'productOffering.id',
                            in: 'query',
                            description: 'Only prices of this offering',
                            schema: { type: 'string', format: 'uuid' },
                            example: DEMO.offering,
                        },
                        { ...param('marketId'), example: DEMO.bihar },
                        param('subscriberId'),
                        param('accountId'),
                        param('effectiveAt'),
                        param('catalogueVersion'),
                    ],
                    responses: listResponses('ProductOfferingPrice', 'Prices'),
                },
            },
            [`${BASE_PATH}/productOfferingPrice/{id}`]: {
                parameters: [param('id')],
                get: {
                    tags: ['ProductOfferingPrice'],
                    operationId: 'retrieveProductOfferingPrice',
                    summary: 'Retrieve one price',
                    description: 'Here `marketId` does not filter: it chooses whose market special prices apply.',
                    parameters: [param('fields'), param('marketId'), param('subscriberId'), param('accountId'), param('effectiveAt')],
                    responses: itemResponses('ProductOfferingPrice'),
                },
            },

            // ---- TMF620 ProductSpecification ------------------------------------------------------------
            [`${BASE_PATH}/productSpecification`]: {
                get: {
                    tags: ['ProductSpecification'],
                    operationId: 'listProductSpecification',
                    summary: 'List product specifications',
                    parameters: [
                        param('offset'),
                        param('limit'),
                        param('fields'),
                        { name: 'name', in: 'query', description: 'Case-insensitive substring of the name', schema: { type: 'string', maxLength: 255 } },
                        { name: 'lifecycleStatus', in: 'query', description: 'Exact lifecycle status, e.g. `Active`', schema: { type: 'string' } },
                    ],
                    responses: listResponses('ProductSpecification', 'Product specifications'),
                },
                post: {
                    tags: ['ProductSpecification'],
                    operationId: 'createProductSpecification',
                    summary: 'Create a product specification',
                    description: `${WRITE_NOTE} Needs permission \`productSpec.manage\`.`,
                    requestBody: { required: true, content: { 'application/json': { schema: ref('ProductSpecification_Create') } } },
                    responses: {
                        '201': {
                            description: 'Created',
                            headers: { Location: { schema: { type: 'string' } } },
                            content: { 'application/json': { schema: ref('ProductSpecification') } },
                        },
                        '400': response('BadRequest'),
                        '403': response('Forbidden'),
                        '409': response('Conflict'),
                    },
                },
            },
            [`${BASE_PATH}/productSpecification/{id}`]: {
                parameters: [param('id')],
                get: {
                    tags: ['ProductSpecification'],
                    operationId: 'retrieveProductSpecification',
                    summary: 'Retrieve a product specification',
                    parameters: [param('fields')],
                    responses: itemResponses('ProductSpecification'),
                },
                patch: {
                    tags: ['ProductSpecification'],
                    operationId: 'patchProductSpecification',
                    summary: 'Update a product specification',
                    description: `${WRITE_NOTE} Needs permission \`productSpec.manage\`.`,
                    requestBody: {
                        required: true,
                        content: {
                            'application/merge-patch+json': { schema: ref('ProductSpecification_Update') },
                            'application/json': { schema: ref('ProductSpecification_Update') },
                        },
                    },
                    responses: { ...itemResponses('ProductSpecification'), '409': response('Conflict') },
                },
                delete: {
                    tags: ['ProductSpecification'],
                    operationId: 'deleteProductSpecification',
                    summary: 'Delete a product specification that nothing uses',
                    description: `${WRITE_NOTE} Needs permission \`productSpec.manage\`.`,
                    responses: { '204': { description: 'Deleted' }, '403': response('Forbidden'), '404': response('NotFound'), '409': response('Conflict') },
                },
            },

            // ---- TMF620 Catalog & Category --------------------------------------------------------------
            [`${BASE_PATH}/catalog`]: {
                get: {
                    tags: ['Catalog and Category'],
                    operationId: 'listCatalog',
                    summary: 'List catalogues, each with its published version',
                    parameters: [param('fields')],
                    responses: listResponses('Catalog', 'Catalogues'),
                },
            },
            [`${BASE_PATH}/catalog/{id}`]: {
                parameters: [param('id')],
                get: {
                    tags: ['Catalog and Category'],
                    operationId: 'retrieveCatalog',
                    summary: 'Retrieve a catalogue',
                    parameters: [param('fields')],
                    responses: itemResponses('Catalog'),
                },
            },
            [`${BASE_PATH}/category`]: {
                get: {
                    tags: ['Catalog and Category'],
                    operationId: 'listCategory',
                    summary: 'List categories (presentation only)',
                    parameters: [param('fields')],
                    responses: listResponses('Category', 'Categories'),
                },
            },
            [`${BASE_PATH}/category/{id}`]: {
                parameters: [param('id')],
                get: {
                    tags: ['Catalog and Category'],
                    operationId: 'retrieveCategory',
                    summary: 'Retrieve a category',
                    parameters: [param('fields')],
                    responses: itemResponses('Category'),
                },
            },

            // ---- TMF674 GeographicSite --------------------------------------------------------------------
            [`${BASE_PATH_674}/geographicSite`]: {
                get: {
                    tags: ['GeographicSite'],
                    operationId: 'listGeographicSite',
                    summary: 'List markets in tree order (parents before children)',
                    description: "Includes markets with no price of their own, which inherit their parent's.",
                    parameters: [
                        param('offset'),
                        param('limit'),
                        param('fields'),
                        { name: 'name', in: 'query', description: 'Case-insensitive substring of the market name', schema: { type: 'string', maxLength: 255 } },
                        { name: 'status', in: 'query', description: 'Exact status', schema: { type: 'string', enum: ['active', 'planned', 'inactive'] } },
                        {
                            name: 'siteRelationship.id',
                            in: 'query',
                            description: 'Only the direct children of this market',
                            schema: { type: 'string', format: 'uuid' },
                            example: DEMO.categoryC,
                        },
                    ],
                    responses: listResponses('GeographicSite', 'Markets'),
                },
            },
            [`${BASE_PATH_674}/geographicSite/{id}`]: {
                parameters: [{ ...param('id'), example: DEMO.bihar }],
                get: {
                    tags: ['GeographicSite'],
                    operationId: 'retrieveGeographicSite',
                    summary: 'Retrieve a market',
                    parameters: [param('fields')],
                    responses: itemResponses('GeographicSite'),
                },
            },

            // ---- Quote (internal API) -------------------------------------------------------------------
            '/api/internal/quote': {
                post: {
                    tags: ['Quote'],
                    operationId: 'quoteOffering',
                    summary: 'Work out exactly what a customer pays, and why',
                    description: [
                        'Read-only full resolution: market availability, eligibility rules, charge stacking, the rate for the market',
                        '(or its nearest parent), special prices, percentage charges, tax and GL accounts.',
                        "Part of the internal API in the engine's own model (snake_case); allowed on the public demo.",
                    ].join(' '),
                    requestBody: {
                        required: true,
                        content: {
                            'application/json': {
                                schema: ref('QuoteRequest'),
                                example: { offering_id: DEMO.familyOffering, market_id: DEMO.karnataka, context: { kyc_status: 'VERIFIED' } },
                            },
                        },
                    },
                    responses: {
                        '200': { description: 'The quote', content: { 'application/json': { schema: ref('Quote') } } },
                        '400': response('InternalBadRequest'),
                        '403': response('InternalForbidden'),
                        '404': response('InternalNotFound'),
                    },
                },
            },

            // ---- Health ----------------------------------------------------------------------------------
            '/health': {
                get: {
                    tags: ['Health'],
                    operationId: 'health',
                    summary: 'Liveness: the process is up',
                    security: [],
                    responses: {
                        '200': { description: 'Up', content: { 'application/json': { schema: { type: 'object', properties: { status: { const: 'ok' } } } } } },
                    },
                },
            },
            '/ready': {
                get: {
                    tags: ['Health'],
                    operationId: 'ready',
                    summary: 'Readiness: the database is reachable',
                    security: [],
                    responses: {
                        '200': {
                            description: 'Ready',
                            content: {
                                'application/json': { schema: { type: 'object', properties: { status: { const: 'ready' }, database: { const: 'ok' } } } },
                            },
                        },
                        '503': { description: 'Database unreachable' },
                    },
                },
            },
        },
        components: {
            securitySchemes: {
                tenantHeader: {
                    type: 'apiKey',
                    in: 'header',
                    name: 'x-tenant-id',
                    description: `Operator (tenant) UUID. Used on the public demo and in development. India demo operator: \`${DEMO.india}\`.`,
                },
                apiKey: {
                    type: 'apiKey',
                    in: 'header',
                    name: 'x-api-key',
                    description: 'API key of a system (CRM, order management). The key decides the operator.',
                },
                bearerKey: { type: 'http', scheme: 'bearer', description: 'The same API key sent as `Authorization: Bearer <key>`.' },
            },
            headers: {
                TotalCount: { description: 'Number of items matching the request', schema: { type: 'integer' } },
                ResultCount: { description: 'Number of items in this response', schema: { type: 'integer' } },
            },
            responses: {
                BadRequest: { description: 'Malformed request', content: { 'application/json': { schema: ref('Error') } } },
                Unauthorized: { description: 'Missing or invalid API key', content: { 'application/json': { schema: ref('Error') } } },
                Forbidden: { description: 'Not allowed (on the read-only demo: every write)', content: { 'application/json': { schema: ref('Error') } } },
                NotFound: { description: 'Not found in this operator', content: { 'application/json': { schema: ref('Error') } } },
                Conflict: { description: 'Locked version, still in use, or duplicate', content: { 'application/json': { schema: ref('Error') } } },
                InternalBadRequest: { description: 'Malformed request', content: { 'application/json': { schema: ref('InternalError') } } },
                InternalForbidden: { description: 'Not allowed', content: { 'application/json': { schema: ref('InternalError') } } },
                InternalNotFound: {
                    description: 'Offering or market not found in this operator',
                    content: { 'application/json': { schema: ref('InternalError') } },
                },
            },
            schemas: {
                TimePeriod: {
                    type: 'object',
                    properties: { startDateTime: { type: 'string', format: 'date-time' }, endDateTime: { type: 'string', format: 'date-time' } },
                },
                Money: {
                    type: 'object',
                    required: ['unit', 'value'],
                    properties: { unit: { type: 'string', description: 'ISO 4217 currency code', example: 'INR' }, value: { type: 'number' } },
                },
                EntityRef: {
                    type: 'object',
                    required: ['id', '@referredType'],
                    properties: {
                        id: { type: 'string' },
                        href: { type: 'string', format: 'uri' },
                        name: { type: 'string' },
                        '@referredType': { type: 'string' },
                    },
                },
                ProductSpecification: {
                    type: 'object',
                    required: ['id', 'href', '@type', 'name', 'lifecycleStatus'],
                    properties: {
                        id: { type: 'string', format: 'uuid' },
                        href: { type: 'string', format: 'uri' },
                        '@type': { const: 'ProductSpecification' },
                        name: { type: 'string' },
                        lifecycleStatus: { type: 'string', enum: ['In design', 'Active', 'Retired', 'Obsolete'] },
                        lastUpdate: { type: 'string', format: 'date-time' },
                        validFor: ref('TimePeriod'),
                    },
                },
                ProductSpecification_Create: {
                    type: 'object',
                    required: ['name'],
                    properties: {
                        name: { type: 'string', maxLength: 255 },
                        lifecycleStatus: { type: 'string', description: 'In study, In design, In test, Active, Launched, Retired, Obsolete or Rejected' },
                        validFor: ref('TimePeriod'),
                    },
                },
                ProductSpecification_Update: {
                    type: 'object',
                    properties: { name: { type: 'string', maxLength: 255 }, lifecycleStatus: { type: 'string' }, validFor: ref('TimePeriod') },
                },
                ProductOffering: {
                    type: 'object',
                    required: ['id', 'href', '@type', 'name', 'lifecycleStatus', 'isBundle', 'isSellable', 'productSpecification'],
                    properties: {
                        id: { type: 'string', format: 'uuid' },
                        href: { type: 'string', format: 'uri' },
                        '@type': { const: 'ProductOffering' },
                        name: { type: 'string' },
                        version: { type: 'string', description: 'Catalogue version label' },
                        lifecycleStatus: {
                            type: 'string',
                            enum: ['In design', 'In test', 'Launched', 'Retired'],
                            description: 'From the catalogue version: DRAFT, APPROVED, RELEASED, RETIRED',
                        },
                        isBundle: { type: 'boolean' },
                        isSellable: { type: 'boolean', description: 'True when the catalogue version is released' },
                        lastUpdate: { type: 'string', format: 'date-time' },
                        validFor: ref('TimePeriod'),
                        productSpecification: ref('EntityRef'),
                        productOfferingPrice: { type: 'array', items: ref('EntityRef') },
                        productOfferingRelationship: { type: 'array', items: ref('ProductOfferingRelationship') },
                        category: { type: 'array', items: ref('EntityRef') },
                    },
                },
                ProductOfferingRelationship: {
                    type: 'object',
                    required: ['id', 'relationshipType'],
                    properties: {
                        id: { type: 'string', format: 'uuid' },
                        href: { type: 'string', format: 'uri' },
                        name: { type: 'string' },
                        relationshipType: { type: 'string', enum: ['requires', 'excludes', 'upgradeTo'] },
                        '@referredType': { const: 'ProductOffering' },
                    },
                },
                ProductOffering_Create: {
                    type: 'object',
                    required: ['name', 'productSpecification'],
                    properties: {
                        name: { type: 'string', maxLength: 255 },
                        isBundle: { type: 'boolean' },
                        productSpecification: { type: 'object', required: ['id'], properties: { id: { type: 'string', format: 'uuid' } } },
                    },
                },
                ProductOffering_Update: {
                    type: 'object',
                    properties: {
                        name: { type: 'string', maxLength: 255 },
                        isBundle: { type: 'boolean' },
                        productSpecification: { type: 'object', required: ['id'], properties: { id: { type: 'string', format: 'uuid' } } },
                    },
                },
                ProductOfferingPrice: {
                    type: 'object',
                    required: ['id', 'href', '@type', 'name', 'lifecycleStatus', 'priceType'],
                    properties: {
                        id: { type: 'string', format: 'uuid' },
                        href: { type: 'string', format: 'uri' },
                        '@type': { const: 'ProductOfferingPrice' },
                        name: { type: 'string' },
                        description: { type: 'string' },
                        lifecycleStatus: { type: 'string' },
                        lastUpdate: { type: 'string', format: 'date-time' },
                        priceType: { type: 'string', enum: ['recurring', 'oneTime', 'usage'] },
                        recurringChargePeriodType: { type: 'string', enum: ['day', 'week', 'month', 'year'] },
                        recurringChargePeriodLength: { type: 'integer', description: 'A quarter is month × 3' },
                        price: ref('Money'),
                        percentage: { type: 'number', description: 'For percentage charges (negative = discount), instead of price' },
                        validFor: ref('TimePeriod'),
                        place: { type: 'array', description: 'The market of the price, resolvable through TMF674', items: ref('EntityRef') },
                        priceResolution: {
                            type: 'object',
                            description: 'Extension: which layer produced the price, and the catalogue value it replaced',
                            properties: {
                                source: { type: 'string', enum: ['SUBSCRIBER', 'ACCOUNT', 'MARKET', 'CATALOGUE_RATE'] },
                                catalogueValue: { type: 'number' },
                            },
                        },
                    },
                },
                Catalog: {
                    type: 'object',
                    required: ['id', 'href', '@type', 'name', 'catalogType', 'lifecycleStatus'],
                    properties: {
                        id: { type: 'string', format: 'uuid' },
                        href: { type: 'string', format: 'uri' },
                        '@type': { const: 'Catalog' },
                        catalogType: { const: 'productCatalog' },
                        name: { type: 'string' },
                        description: { type: 'string' },
                        version: { type: 'string', description: 'Published version label' },
                        lifecycleStatus: { type: 'string' },
                        lastUpdate: { type: 'string', format: 'date-time' },
                        validFor: ref('TimePeriod'),
                    },
                },
                Category: {
                    type: 'object',
                    required: ['id', 'href', '@type', 'name', 'isRoot', 'lifecycleStatus'],
                    properties: {
                        id: { type: 'string', format: 'uuid' },
                        href: { type: 'string', format: 'uri' },
                        '@type': { const: 'Category' },
                        name: { type: 'string' },
                        isRoot: { type: 'boolean' },
                        parentId: { type: 'string', format: 'uuid' },
                        lifecycleStatus: { type: 'string' },
                        lastUpdate: { type: 'string', format: 'date-time' },
                    },
                },
                GeographicSite: {
                    type: 'object',
                    required: ['id', 'href', '@type', 'code', 'name', 'status', 'siteRelationship'],
                    properties: {
                        id: { type: 'string', format: 'uuid' },
                        href: { type: 'string', format: 'uri' },
                        '@type': { const: 'GeographicSite' },
                        code: { type: 'string', example: 'BR' },
                        name: { type: 'string', example: 'Bihar & Jharkhand' },
                        status: { type: 'string', enum: ['active', 'planned', 'inactive'] },
                        siteRelationship: {
                            type: 'array',
                            description: 'The parent market, if any',
                            items: {
                                type: 'object',
                                properties: {
                                    id: { type: 'string', format: 'uuid' },
                                    href: { type: 'string', format: 'uri' },
                                    relationshipType: { const: 'isPartOf' },
                                    '@type': { const: 'SiteRelationship' },
                                },
                            },
                        },
                    },
                },
                Error: {
                    type: 'object',
                    description: 'TMF630 Error',
                    required: ['@type', 'code', 'reason', 'status'],
                    properties: {
                        '@type': { const: 'Error' },
                        code: { type: 'string', example: 'FORBIDDEN' },
                        reason: { type: 'string' },
                        message: { type: 'string', description: 'Details, as JSON text' },
                        status: { type: 'string', example: '403' },
                        requestId: { type: 'string' },
                    },
                },
                InternalError: {
                    type: 'object',
                    properties: {
                        error: { type: 'object', properties: { code: { type: 'string' }, message: { type: 'string' }, details: {} } },
                        requestId: { type: 'string' },
                    },
                },
                QuoteRequest: {
                    type: 'object',
                    required: ['offering_id', 'market_id'],
                    additionalProperties: false,
                    properties: {
                        offering_id: { type: 'string', format: 'uuid' },
                        market_id: { type: 'string', format: 'uuid' },
                        subscriber_id: { type: 'string', maxLength: 255 },
                        account_id: { type: 'string', maxLength: 255 },
                        effective_at: { type: 'string', format: 'date-time' },
                        context: {
                            type: 'object',
                            description: 'Facts the eligibility rules check, e.g. {"kyc_status": "VERIFIED"}',
                            additionalProperties: true,
                        },
                    },
                },
                QuoteLine: {
                    type: 'object',
                    properties: {
                        charge_code: { type: 'string' },
                        charge_name: { type: 'string' },
                        charge_type: { type: 'string', enum: ['RECURRING', 'ONE_TIME', 'USAGE'] },
                        charge_period: { type: ['string', 'null'] },
                        calculation_type: { type: 'string', enum: ['FLAT', 'PERCENTAGE'] },
                        stacking_rule: { type: 'string', enum: ['ADDITIVE', 'OVERRIDE'] },
                        priority: { type: 'integer' },
                        status: { type: 'string', enum: ['PRICED', 'NO_RATE'] },
                        rate_market_id: { type: ['string', 'null'], description: 'The market whose rate applied (this one or a parent)' },
                        currency_code: { type: ['string', 'null'] },
                        catalogue_amount: { type: ['string', 'null'], description: 'Decimal string, up to 6 fraction digits' },
                        resolved_amount: { type: ['string', 'null'] },
                        resolution_source: { type: ['string', 'null'], enum: ['SUBSCRIBER', 'ACCOUNT', 'MARKET', 'CATALOGUE_RATE', null] },
                        percentage_base: { type: ['string', 'null'] },
                        net_amount: { type: ['string', 'null'] },
                        taxes: {
                            type: 'array',
                            items: {
                                type: 'object',
                                properties: {
                                    tax_name: { type: 'string' },
                                    tax_rate: { type: 'number' },
                                    fallback_level: { type: 'string' },
                                    tax_amount: { type: 'string' },
                                },
                            },
                        },
                        tax_amount: { type: ['string', 'null'] },
                        gross_amount: { type: ['string', 'null'] },
                        journals: {
                            type: 'array',
                            items: { type: 'object', properties: { gl_code: { type: 'string' }, gl_description: { type: ['string', 'null'] } } },
                        },
                    },
                },
                Quote: {
                    type: 'object',
                    properties: {
                        offering: {
                            type: 'object',
                            properties: {
                                id: { type: 'string' },
                                code: { type: 'string' },
                                name: { type: 'string' },
                                version: { type: 'string' },
                                version_status: { type: 'string' },
                            },
                        },
                        market: {
                            type: 'object',
                            properties: { id: { type: 'string' }, code: { type: 'string' }, name: { type: 'string' }, timezone: { type: ['string', 'null'] } },
                        },
                        effective_at: { type: 'string', format: 'date-time' },
                        sellable: { type: 'boolean', description: 'Market allows it, every eligibility rule passes, and every charge has a price' },
                        eligibility: {
                            type: 'object',
                            properties: { allowed: { type: 'boolean' }, reason: { type: 'string' }, decided_by_market_id: { type: ['string', 'null'] } },
                        },
                        policy: {
                            type: 'object',
                            properties: {
                                passed: { type: 'boolean' },
                                failed_rule_ids: { type: 'array', items: { type: 'string' } },
                                evaluated_rules: { type: 'array', items: {} },
                            },
                        },
                        relationships: {
                            type: 'array',
                            items: {
                                type: 'object',
                                properties: {
                                    type: { type: 'string' },
                                    target_offering_id: { type: 'string' },
                                    target_code: { type: 'string' },
                                    target_name: { type: 'string' },
                                },
                            },
                        },
                        lines: { type: 'array', items: ref('QuoteLine') },
                        totals: {
                            type: 'array',
                            items: {
                                type: 'object',
                                properties: {
                                    currency_code: { type: 'string' },
                                    charge_type: { type: 'string' },
                                    charge_period: { type: ['string', 'null'] },
                                    net: { type: 'string' },
                                    tax: { type: 'string' },
                                    gross: { type: 'string' },
                                },
                            },
                        },
                        warnings: { type: 'array', items: { type: 'string' } },
                    },
                },
            },
        },
    };
}
