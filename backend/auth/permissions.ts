import { NextFunction, Request, RequestHandler, Response } from 'express';
import { forbidden, notFound } from '../http/errors';

/**
 * The permission catalogue (docs/access-control.md §4). Must match the `permission` table seeded by
 * migration 021; a test compares the two.
 */
export const PERMISSIONS = [
    'catalogue.read',
    'quote.run',
    'catalogue.manage',
    'offering.edit',
    'price.edit',
    'specialPrice.manage',
    'version.approve',
    'version.release',
    'version.retire',
    'productSpec.manage',
    'market.manage',
    'policy.manage',
    'finance.manage',
    'category.manage',
    'audit.read',
    'user.manage',
    'apiClient.manage',
] as const;

export type Permission = (typeof PERMISSIONS)[number];

/** What a read-only caller may do: the standard Viewer role. */
export const READER_PERMISSIONS: readonly Permission[] = ['catalogue.read', 'quote.run', 'audit.read'];

/** What anyone may do on the public read-only demo (AUTH_MODE=demo): read the catalogue and run quotes. */
export const DEMO_PERMISSIONS: readonly Permission[] = ['catalogue.read', 'quote.run'];

/** Readable names, used in refusal messages so people know what to ask for. */
const LABELS: Record<Permission, string> = {
    'catalogue.read': 'read the catalogue',
    'quote.run': 'run quotes',
    'catalogue.manage': 'manage catalogues and versions',
    'offering.edit': 'edit offerings',
    'price.edit': 'edit prices',
    'specialPrice.manage': 'manage special prices',
    'version.approve': 'approve versions',
    'version.release': 'release versions',
    'version.retire': 'retire versions',
    'productSpec.manage': 'manage products, charges and services',
    'market.manage': 'manage markets and currencies',
    'policy.manage': 'manage eligibility rules',
    'finance.manage': 'manage taxes and GL accounts',
    'category.manage': 'manage categories',
    'audit.read': 'read the audit log',
    'user.manage': 'manage people and roles',
    'apiClient.manage': 'manage API keys',
};

export function hasPermission(req: Request, permission: Permission): boolean {
    return req.ctx?.permissions?.includes(permission) ?? false;
}

/** Throws 403 naming the missing permission. */
export function assertPermission(req: Request, permission: Permission): void {
    if (!hasPermission(req, permission)) {
        throw forbidden(`You do not have permission to ${LABELS[permission]} in this operator`, { permission });
    }
}

/** Route guard. The permission is also attached to the handler so tests can list every route's rule. */
export function requirePermission(permission: Permission): RequestHandler & { permission: Permission } {
    const guard = (req: Request, _res: Response, next: NextFunction) => {
        try {
            assertPermission(req, permission);
            next();
        } catch (err) {
            next(err);
        }
    };
    return Object.assign(guard, { permission });
}

/**
 * Deny-by-default guard for routers whose routes are matched by a table rather than declared one by
 * one (TMF620, TMF674): a request that matches no rule is answered 404 and never reaches the router,
 * so an operation added to the router but not to the table cannot be used.
 */
export function permissionTable(rules: { method: string; path: RegExp; permission: Permission }[]): RequestHandler {
    return (req, _res, next) => {
        const rule = rules.find((r) => (r.method === req.method || (r.method === 'GET' && req.method === 'HEAD')) && r.path.test(req.path));
        if (!rule) {
            next(notFound('Resource', req.path));
            return;
        }
        try {
            assertPermission(req, rule.permission);
            next();
        } catch (err) {
            next(err);
        }
    };
}
