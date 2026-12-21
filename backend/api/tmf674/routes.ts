import { Request, Router } from 'express';
import { pool } from '../../db/pool';
import { notFound } from '../../http/errors';
import { asyncHandler, ctx } from '../../http/middleware';
import { baseUrl, project, sendList } from '../../http/tmf';
import { optionalString, pagination, parseId } from '../../http/validate';
import { MarketRow, markets } from '../../repositories/referenceRepository';

/**
 * TMF674 Geographic Site Management v5 (read-only): the markets a catalogue is sold in.
 *
 * Adapter layer only. TMF620 prices reference markets through `place`; this API lets the same
 * consumers resolve those references and list every market with its hierarchy (e.g. India's 22
 * telecom circles), including markets that have no price of their own and inherit one.
 * Internal fields (tenant, currency, time zone, pricing flags) are never exposed.
 */
export const BASE_PATH_674 = '/geographicSiteManagement/v5';
export const tmf674Router = Router();

export interface TMFGeographicSite {
    id: string;
    href: string;
    '@type': 'GeographicSite';
    code: string;
    name: string;
    status: string;
    siteRelationship: { id: string; href: string; relationshipType: 'isPartOf'; '@type': 'SiteRelationship' }[];
}

const STATUS: Record<string, string> = { DRAFT: 'planned', ACTIVE: 'active', RETIRED: 'inactive', OBSOLETE: 'inactive' };

export function toGeographicSite(base: string, m: MarketRow): TMFGeographicSite {
    const href = (id: string) => `${base}${BASE_PATH_674}/geographicSite/${id}`;
    return {
        id: m.id,
        href: href(m.id),
        '@type': 'GeographicSite',
        code: m.market_code,
        name: m.market_name,
        status: STATUS[m.status] ?? m.status.toLowerCase(),
        siteRelationship: m.parent_market_id
            ? [{ id: m.parent_market_id, href: href(m.parent_market_id), relationshipType: 'isPartOf', '@type': 'SiteRelationship' }]
            : [],
    };
}

const t = (req: Request) => ctx(req).tenantId;

/** Parents before children, siblings by name: a stable order that renders directly as a tree. */
function treeOrder(rows: MarketRow[]): MarketRow[] {
    const children = new Map<string, MarketRow[]>();
    for (const r of rows) {
        const key = r.parent_market_id ?? '';
        if (!children.has(key)) children.set(key, []);
        children.get(key)!.push(r);
    }
    for (const list of children.values()) list.sort((a, b) => a.market_name.localeCompare(b.market_name));
    const ids = new Set(rows.map((r) => r.id));
    const out: MarketRow[] = [];
    const visit = (parent: string) => {
        for (const r of children.get(parent) ?? []) {
            out.push(r);
            visit(r.id);
        }
    };
    visit('');
    // Rows whose parent is outside the result (cannot happen today, but never drop data).
    for (const r of rows) if (r.parent_market_id && !ids.has(r.parent_market_id) && !out.includes(r)) out.push(r);
    return out;
}

tmf674Router.get(
    '/geographicSite',
    asyncHandler(async (req, res) => {
        const { limit, offset } = pagination(req.query);
        const name = optionalString(req.query.name, 'name')?.toLowerCase();
        const status = optionalString(req.query.status, 'status')?.toLowerCase();
        const parent = req.query['siteRelationship.id'] === undefined ? undefined : parseId(req.query['siteRelationship.id'], 'siteRelationship.id');
        const base = baseUrl(req);
        const sites = treeOrder(await markets.list(pool, t(req)))
            .filter((m) => (parent === undefined || m.parent_market_id === parent) && (!name || m.market_name.toLowerCase().includes(name)))
            .map((m) => toGeographicSite(base, m))
            .filter((s) => !status || s.status === status);
        sendList(req, res, sites.slice(offset, offset + limit) as any[], sites.length);
    })
);

tmf674Router.get(
    '/geographicSite/:id',
    asyncHandler(async (req, res) => {
        const row = await markets.get(pool, t(req), parseId(req.params.id));
        if (!row) throw notFound('GeographicSite', req.params.id as string);
        res.json(project(req, toGeographicSite(baseUrl(req), row) as any));
    })
);
