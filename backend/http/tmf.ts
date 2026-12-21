import { Request, Response } from 'express';
import { config } from '../config';

/** Shared TMF630 conventions used by every TM Forum API in the adapter layer. */

/** Base URL for href values: PUBLIC_BASE_URL when set, otherwise the request's own host. */
export const baseUrl = (req: Request): string => config.publicBaseUrl ?? `${req.protocol}://${req.get('host')}`;

/** Attribute selection: ?fields=name,status (id, href and @type are always kept). */
export function project<T extends Record<string, unknown>>(req: Request, resource: T): Partial<T> {
    const fields = typeof req.query.fields === 'string' ? req.query.fields : undefined;
    if (!fields) return resource;
    const keep = new Set([
        'id',
        'href',
        '@type',
        ...fields
            .split(',')
            .map((f) => f.trim())
            .filter(Boolean),
    ]);
    return Object.fromEntries(Object.entries(resource).filter(([k]) => keep.has(k))) as Partial<T>;
}

/** Sends a page of a collection with X-Total-Count / X-Result-Count, and 206 when more exist. */
export function sendList(req: Request, res: Response, items: Record<string, unknown>[], total: number): void {
    res.setHeader('X-Total-Count', String(total));
    res.setHeader('X-Result-Count', String(items.length));
    res.status(items.length < total ? 206 : 200).json(items.map((i) => project(req, i)));
}
