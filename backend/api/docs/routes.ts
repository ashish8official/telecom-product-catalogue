import fs from 'fs';
import path from 'path';
import express, { Router } from 'express';
import { config } from '../../config';
import { openApiDocument } from './openapi';

/**
 * Public API documentation, no sign-in needed:
 *   GET /openapi.json   the OpenAPI 3.1 description of TMF620, TMF674 and the quote endpoint
 *   GET /docs/          interactive docs (Swagger UI, served locally so the strict CSP still holds)
 */
export const docsRouter = Router();

const document = openApiDocument(config.version);
const maxAge = config.isProduction ? '1h' : 0;

docsRouter.get('/openapi.json', (_req, res) => {
    res.set('Cache-Control', config.isProduction ? 'public, max-age=300' : 'no-store').json(document);
});

// Only the two Swagger UI files the page loads; the package also ships a demo page and source maps.
// Read once at start-up and served from memory, so a request never touches the file system.
const swaggerUiDir = path.dirname(require.resolve('swagger-ui-dist/package.json'));
for (const [file, type] of [
    ['swagger-ui.css', 'text/css'],
    ['swagger-ui-bundle.js', 'application/javascript'],
] as const) {
    const body = fs.readFileSync(path.join(swaggerUiDir, file));
    docsRouter.get(`/docs/swagger-ui/${file}`, (_req, res) => {
        res.type(type)
            .set('Cache-Control', config.isProduction ? 'public, max-age=3600' : 'no-store')
            .send(body);
    });
}
// Express 5 matches "/docs" and "/docs/" alike: redirect only when the slash is really missing, so the
// page's relative URLs resolve.
docsRouter.get('/docs', (req, res, next) => (req.originalUrl.split('?')[0].endsWith('/') ? next() : res.redirect(301, '/docs/')));
docsRouter.use('/docs', express.static(path.join(config.paths.frontend, 'api-docs'), { index: 'index.html', maxAge }));
