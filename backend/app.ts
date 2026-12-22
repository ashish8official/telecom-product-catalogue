import crypto from 'crypto';
import path from 'path';
import cors from 'cors';
import express, { NextFunction, Request, Response } from 'express';
import { docsRouter } from './api/docs/routes';
import { internalRouter } from './api/internal/routes';
import { permissionTable } from './auth/permissions';
import { authRouter } from './auth/routes';
import { BASE_PATH } from './api/tmf620/adapter';
import { tmf620Router } from './api/tmf620/routes';
import { BASE_PATH_674, tmf674Router } from './api/tmf674/routes';
import { config } from './config';
import { pingDatabase, pool } from './db/pool';
import { metrics } from './http/metrics';
import { notFound } from './http/errors';
import { rateLimit } from './http/rateLimit';
import { accessLog, jsonErrorHandler, requestId, securityHeaders, tenantContext, tmfErrorHandler } from './http/middleware';

export function createApp() {
    const app = express();

    app.disable('x-powered-by');
    app.set('trust proxy', config.trustProxy);
    app.set('query parser', 'extended');

    app.use(requestId);
    app.use(accessLog);
    app.use(securityHeaders);
    app.use(
        cors({
            // Same-origin UIs need no CORS. Other browser origins must be listed in CORS_ORIGINS.
            origin: config.corsOrigins.length ? config.corsOrigins : false,
            exposedHeaders: ['X-Total-Count', 'X-Result-Count', 'X-Request-Id', 'Location'],
        })
    );
    app.use(express.json({ limit: '1mb', type: ['application/json', 'application/merge-patch+json', 'application/*+json'] }));

    // Liveness: the process is up. Readiness: it can reach the database.
    app.get('/health', (_req, res) => void res.json({ status: 'ok' }));
    app.get('/ready', async (_req, res) => {
        try {
            await pingDatabase();
            res.json({ status: 'ready', database: 'ok' });
        } catch {
            res.status(503).json({ status: 'unavailable', database: 'unreachable' });
        }
    });

    // Prometheus metrics (docs/operations.md). Needs "Authorization: Bearer <METRICS_TOKEN>" when a
    // token is set; in production it is hidden unless a token is set.
    app.get('/metrics', async (req, res, next) => {
        if (config.metricsToken) {
            const sent = req.header('authorization')?.match(/^Bearer\s+(.+)$/i)?.[1] ?? '';
            const a = Buffer.from(sent);
            const b = Buffer.from(config.metricsToken);
            if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
                res.status(401).type('text/plain').send('metrics token required\n');
                return;
            }
        } else if (config.isProduction) {
            next();
            return;
        }
        let databaseUp = 1;
        try {
            await pingDatabase();
        } catch {
            databaseUp = 0;
        }
        res.type('text/plain; version=0.0.4').set('Cache-Control', 'no-store').send(metrics.render(pool, databaseUp));
    });

    // Rate limits per client IP, checked before anything touches the database (http/rateLimit.ts).
    // Health, readiness, metrics and the static UIs are not limited.
    const apiLimit = rateLimit('api', config.rateLimits.perMinute);
    app.use(['/auth', '/api', '/openapi.json', BASE_PATH, BASE_PATH_674], apiLimit);
    app.use(['/auth/login', '/auth/callback', '/auth/dev-login'], rateLimit('signin', config.rateLimits.signInPerMinute));
    app.post('/api/internal/quote', rateLimit('quote', config.rateLimits.quotePerMinute));

    // Console sign-in (Entra ID or demo users) and the public description of how this server signs people in.
    app.use('/auth', authRouter);
    app.use('/auth', jsonErrorHandler);
    app.get(
        '/api/auth-mode',
        (_req, res) =>
            void res.json({
                mode: config.auth.mode,
                apiKeysRequired: config.auth.mode === 'keys',
                signIn: config.auth.mode === 'dev' || config.auth.mode === 'oidc',
                providerName: config.auth.mode === 'oidc' ? config.auth.oidc.providerName : config.auth.mode === 'dev' ? 'demo users' : null,
                readOnly: config.auth.mode === 'demo',
            })
    );

    // Public API documentation: /openapi.json and the interactive docs at /docs/.
    app.use(docsRouter);

    // TMF620 adapter layer: the external integration surface.
    // Every TMF operation is listed with its permission; anything not listed is refused.
    const tmf620Permissions = permissionTable([
        { method: 'GET', path: /^\/(productSpecification|productOffering|productOfferingPrice|catalog|category)(\/[^/]+)?$/, permission: 'catalogue.read' },
        { method: 'POST', path: /^\/productSpecification$/, permission: 'productSpec.manage' },
        { method: 'PATCH', path: /^\/productSpecification\/[^/]+$/, permission: 'productSpec.manage' },
        { method: 'DELETE', path: /^\/productSpecification\/[^/]+$/, permission: 'productSpec.manage' },
        { method: 'POST', path: /^\/productOffering$/, permission: 'offering.edit' },
        { method: 'PATCH', path: /^\/productOffering\/[^/]+$/, permission: 'offering.edit' },
        { method: 'DELETE', path: /^\/productOffering\/[^/]+$/, permission: 'offering.edit' },
    ]);
    app.use(BASE_PATH, tenantContext, tmf620Permissions, tmf620Router);
    app.use(BASE_PATH, (req: Request, _res: Response, next: NextFunction) => next(notFound('Resource', req.path)));
    app.use(BASE_PATH, tmfErrorHandler);

    // TMF674 (read-only): the markets prices refer to, with their hierarchy.
    app.use(
        BASE_PATH_674,
        tenantContext,
        permissionTable([{ method: 'GET', path: /^\/geographicSite(\/[^/]+)?$/, permission: 'catalogue.read' }]),
        tmf674Router
    );
    app.use(BASE_PATH_674, (req: Request, _res: Response, next: NextFunction) => next(notFound('Resource', req.path)));
    app.use(BASE_PATH_674, tmfErrorHandler);

    // Internal administration API for the catalogue admin UI.
    app.use('/api/internal', tenantContext, internalRouter);
    app.use('/api/internal', (req: Request, _res: Response, next: NextFunction) => next(notFound('Endpoint', req.path)));
    app.use('/api/internal', jsonErrorHandler);

    // Static UIs. They are plain files; everything they show comes through the APIs above.
    const staticOptions = { index: 'index.html', maxAge: config.isProduction ? '1h' : 0 };
    app.use('/admin', express.static(path.join(config.paths.frontend, 'catalogue-admin'), staticOptions));
    app.use('/viewer', express.static(path.join(config.paths.frontend, 'catalogue-viewer'), staticOptions));
    app.use('/assets', express.static(path.join(config.paths.frontend, 'shared'), staticOptions));
    app.get('/', (_req, res) => res.redirect('/admin/'));

    app.use((req: Request, _res: Response, next: NextFunction) => next(notFound('Path', req.path)));
    app.use(jsonErrorHandler);

    return app;
}

export const app = createApp();
