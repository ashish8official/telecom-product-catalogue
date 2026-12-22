import crypto from 'crypto';
import { NextFunction, Request, Response } from 'express';
import { DEMO_PERMISSIONS, Permission, PERMISSIONS, READER_PERMISSIONS } from '../auth/permissions';
import { sessionUser } from '../auth/sessions';
import { ApiRole, config, isUuid } from '../config';
import { Actor, pool, RequestEndedError, runAsActor } from '../db/pool';
import { operatorAccess } from '../services/accessService';
import { authenticateApiKey } from '../services/apiKeyService';
import { AppError, badRequest, forbidden, toAppError, unauthorized } from './errors';
import { logger } from './logger';
import { metrics } from './metrics';

export interface RequestContext {
    requestId: string;
    tenantId: string;
    /** "reader" when every permission only reads; kept for display and older clients. */
    role: ApiRole;
    /** What the caller may do in this operator. Every route checks one of these. */
    permissions: Permission[];
    authMode: 'api-key' | 'dev-header' | 'session' | 'demo';
    /** Signed-in person (session mode only). */
    userId?: string;
    userLabel?: string;
    /** Their roles in this operator (session mode only). */
    roles?: string[];
    /** Short SHA-256 fingerprint identifying an API_KEYS key in the audit log (development keys only). */
    apiKeyFingerprint?: string;
    /** The api_client row of a managed key, and its name and prefix for the audit log. */
    apiClientId?: string;
    apiClientLabel?: string;
}

const READ_ONLY = new Set<Permission>(READER_PERMISSIONS);
const levelOf = (permissions: readonly Permission[]): ApiRole => (permissions.some((p) => !READ_ONLY.has(p)) ? 'admin' : 'reader');
/**
 * API_KEYS keys (development and tests only; refused in production) have two levels: admin holds
 * every permission, reader the Viewer permissions. Real integrations use managed keys (api_client),
 * which hold one of the operator's roles: services/apiKeyService.ts.
 */
const keyPermissions = (role: ApiRole): Permission[] => (role === 'admin' ? [...PERMISSIONS] : [...READER_PERMISSIONS]);

declare global {
    // eslint-disable-next-line @typescript-eslint/no-namespace
    namespace Express {
        interface Request {
            requestId: string;
            ctx?: RequestContext;
        }
    }
}

export function requestId(req: Request, res: Response, next: NextFunction): void {
    const incoming = req.header('x-request-id');
    req.requestId = incoming && /^[\w.:-]{1,100}$/.test(incoming) ? incoming : crypto.randomUUID();
    res.setHeader('X-Request-Id', req.requestId);
    next();
}

const API_MOUNTS = ['/api/internal', '/productCatalogManagement/v5', '/geographicSiteManagement/v5', '/auth'];

/** The route pattern a request matched, e.g. "/api/internal/offerings/:id" — never the raw URL, so metric labels stay few. */
function routeLabel(req: Request): string {
    const url = req.originalUrl.split('?')[0];
    if (['/health', '/ready', '/metrics'].includes(url)) return url;
    const mount = API_MOUNTS.find((m) => url === m || url.startsWith(m + '/'));
    if (mount) return req.route?.path ? mount + String(req.route.path) : `${mount} (no route)`;
    if (/^\/(admin|viewer|assets)(\/|$)/.test(url) || url === '/') return 'static';
    return '(no route)';
}

export function accessLog(req: Request, res: Response, next: NextFunction): void {
    const started = process.hrtime.bigint();
    res.on('finish', () => {
        metrics.httpRequest(req.method, routeLabel(req), res.statusCode, Number(process.hrtime.bigint() - started) / 1e9);
        if (req.path === '/health' || req.path === '/ready' || req.path === '/metrics') return;
        logger.info('request', {
            requestId: req.requestId,
            method: req.method,
            path: req.originalUrl.split('?')[0],
            status: res.statusCode,
            durationMs: Number((process.hrtime.bigint() - started) / 1_000_000n),
            tenantId: req.ctx?.tenantId,
        });
    });
    next();
}

/** Conservative security headers (the subset of helmet's defaults that matters for a JSON API + static UI). */
export function securityHeaders(_req: Request, res: Response, next: NextFunction): void {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
    res.setHeader(
        'Content-Security-Policy',
        "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'"
    );
    if (config.isProduction) res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    next();
}

function timingSafeLookup(presented: string) {
    const presentedBuf = Buffer.from(presented);
    for (const [key, entry] of config.apiKeys) {
        const keyBuf = Buffer.from(key);
        if (keyBuf.length === presentedBuf.length && crypto.timingSafeEqual(keyBuf, presentedBuf)) return entry;
    }
    return undefined;
}

const isWrite = (req: Request) => req.method !== 'GET' && req.method !== 'HEAD' && req.method !== 'OPTIONS';

/**
 * Identifies the caller and their operator (tenant):
 *
 *   1. An API key (x-api-key or "Authorization: Bearer"), in any mode: the key decides the operator;
 *      an x-tenant-id header that disagrees is rejected.
 *   2. AUTH_MODE=dev or oidc: a signed-in person. x-tenant-id names the operator, and it must be one
 *      where they hold an unexpired role. Writes also need the x-requested-with header (CSRF guard).
 *   3. AUTH_MODE=demo (public read-only demo): x-tenant-id must name a demo operator, and the caller
 *      may only read and run quotes; every write is refused by the route permissions.
 *   4. AUTH_MODE=open (development only): x-tenant-id is trusted and the caller is admin.
 */
export async function tenantContext(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
        const bearer = req.header('authorization')?.match(/^Bearer\s+(.+)$/i)?.[1];
        const apiKey = req.header('x-api-key') || bearer;
        const headerTenant = req.header('x-tenant-id');
        const mode = config.auth.mode;

        if (apiKey) {
            // A managed key (stored as a hash, one role, revocable), else a development API_KEYS key.
            const managed = await authenticateApiKey(apiKey);
            const entry = managed ? undefined : config.apiKeys.size > 0 ? timingSafeLookup(apiKey) : undefined;
            if (!managed && !entry) throw unauthorized('The API key is not valid, has expired or was revoked');
            const keyTenant = managed ? managed.tenantId : entry!.tenantId;
            if (headerTenant && headerTenant.toLowerCase() !== keyTenant) {
                throw forbidden('x-tenant-id does not match the tenant of the API key');
            }
            if (managed) {
                const permissions = managed.permissions.filter((p): p is Permission => (PERMISSIONS as readonly string[]).includes(p));
                req.ctx = {
                    requestId: req.requestId,
                    tenantId: keyTenant,
                    role: levelOf(permissions),
                    authMode: 'api-key',
                    permissions,
                    roles: [managed.role],
                    apiClientId: managed.id,
                    apiClientLabel: `API key ${managed.name} (${managed.prefix}, ${managed.role})`,
                };
            } else {
                req.ctx = {
                    requestId: req.requestId,
                    tenantId: keyTenant,
                    role: entry!.role,
                    authMode: 'api-key',
                    permissions: keyPermissions(entry!.role),
                    apiKeyFingerprint: crypto.createHash('sha256').update(apiKey).digest('hex').slice(0, 8),
                };
            }
        } else if (mode === 'keys') {
            throw unauthorized(apiKey ? 'The API key is not valid' : 'An API key is required (x-api-key header or Authorization: Bearer)');
        } else if (mode === 'dev' || mode === 'oidc') {
            const user = await sessionUser(pool, req);
            if (!user) throw unauthorized('Please sign in');
            if (!headerTenant) throw badRequest('x-tenant-id header is required');
            if (!isUuid(headerTenant)) throw badRequest('x-tenant-id must be a UUID');
            const tenantId = headerTenant.toLowerCase();
            const access = await operatorAccess(pool, user.userId, tenantId);
            if (!access) throw forbidden('You have no role in this operator');
            if (isWrite(req) && req.header('x-requested-with') !== 'catalogue') {
                throw forbidden('This request must come from the catalogue application');
            }
            const permissions = access.permissions.filter((p): p is Permission => (PERMISSIONS as readonly string[]).includes(p));
            req.ctx = {
                requestId: req.requestId,
                tenantId,
                role: levelOf(permissions),
                authMode: 'session',
                userId: user.userId,
                userLabel: user.email,
                roles: access.roles,
                permissions,
            };
        } else if (mode === 'demo') {
            if (!headerTenant) throw badRequest('x-tenant-id header is required');
            if (!isUuid(headerTenant)) throw badRequest('x-tenant-id must be a UUID');
            const tenantId = headerTenant.toLowerCase();
            if (!config.auth.demoTenantIds.includes(tenantId)) {
                throw forbidden('This read-only demo only serves the demo operators', { operators: config.auth.demoTenantIds });
            }
            req.ctx = { requestId: req.requestId, tenantId, role: 'reader', authMode: 'demo', permissions: [...DEMO_PERMISSIONS] };
        } else {
            if (!headerTenant) throw badRequest('x-tenant-id header is required');
            if (!isUuid(headerTenant)) throw badRequest('x-tenant-id must be a UUID');
            // Development only: no identity, so everything is allowed.
            req.ctx = { requestId: req.requestId, tenantId: headerTenant.toLowerCase(), role: 'admin', authMode: 'dev-header', permissions: [...PERMISSIONS] };
        }
        // Every request runs on its own connection as this operator only (row-level security,
        // migration 023); changes are recorded in the audit log with who made them (migration 022).
        const { done } = await runAsActor(actorOf(req), () => next());
        res.once('finish', done);
        res.once('close', done);
        // The caller may have gone away while the request waited for a connection: then 'close'
        // has already fired and would never call done, leaking the connection.
        if (res.writableFinished || res.destroyed || req.socket?.destroyed) void done();
    } catch (err) {
        next(err);
    }
}

/** Who is acting, as recorded in the audit log. API keys are identified by a fingerprint, never the key. */
export function actorOf(req: Request): Actor {
    const c = ctx(req);
    const base = { tenantId: c.tenantId, requestId: req.requestId };
    if (c.authMode === 'session') return { ...base, type: 'USER', id: c.userId, label: c.userLabel ?? 'unknown user' };
    if (c.authMode === 'api-key') {
        if (c.apiClientId) return { ...base, type: 'API_CLIENT', id: c.apiClientId, label: c.apiClientLabel ?? 'API key' };
        return { ...base, type: 'API_CLIENT', label: `API key ${c.apiKeyFingerprint} (${c.role})` };
    }
    if (c.authMode === 'demo') return { ...base, type: 'SYSTEM', label: 'public read-only demo' };
    return { ...base, type: 'SYSTEM', label: 'development mode (no sign-in)' };
}

export function ctx(req: Request): RequestContext {
    if (!req.ctx) throw new AppError(500, 'INTERNAL_ERROR', 'Request context missing');
    return req.ctx;
}

/** Wraps an async handler so rejected promises reach the error middleware. */
export const asyncHandler =
    <T extends (req: Request, res: Response, next: NextFunction) => Promise<unknown>>(fn: T) =>
    (req: Request, res: Response, next: NextFunction) => {
        fn(req, res, next).catch(next);
    };

function logIfServerError(err: unknown, appErr: AppError, req: Request): void {
    if (err instanceof RequestEndedError) {
        // Not a fault: the caller went away before the answer was ready.
        logger.info('request abandoned by caller', { requestId: req.requestId, path: req.originalUrl });
        return;
    }
    if (appErr.status >= 500) {
        logger.error('unhandled error', {
            requestId: req.requestId,
            path: req.originalUrl,
            error: err instanceof Error ? err.message : String(err),
            stack: err instanceof Error ? err.stack : undefined,
        });
    }
}

/** Plain JSON errors for the internal API and anything outside TMF620. */
export function jsonErrorHandler(err: unknown, req: Request, res: Response, _next: NextFunction): void {
    const appErr = toAppError(err);
    logIfServerError(err, appErr, req);
    res.status(appErr.status).json({
        error: { code: appErr.code, message: appErr.message, ...(appErr.details ? { details: appErr.details } : {}) },
        requestId: req.requestId,
    });
}

/** TMF630 / TMF620 Error resource shape. */
export function tmfErrorHandler(err: unknown, req: Request, res: Response, _next: NextFunction): void {
    const appErr = toAppError(err);
    logIfServerError(err, appErr, req);
    res.status(appErr.status).json({
        '@type': 'Error',
        code: appErr.code,
        reason: appErr.message,
        message: appErr.details ? JSON.stringify(appErr.details) : undefined,
        status: String(appErr.status),
        requestId: req.requestId,
    });
}
