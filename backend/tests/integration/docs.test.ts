import request from 'supertest';
import { app } from '../../app';
import { closePool } from '../../db/pool';
import { BASE_PATH } from '../../api/tmf620/adapter';
import { tmf620Router } from '../../api/tmf620/routes';
import { BASE_PATH_674, tmf674Router } from '../../api/tmf674/routes';
import { openApiDocument } from '../../api/docs/openapi';

/** /openapi.json and the interactive docs at /docs/, and that the description matches the routers. */

afterAll(() => closePool());

/** "METHOD /path/{id}" for every route registered on an Express router. */
function routesOf(router: any, base: string): string[] {
    return router.stack
        .filter((layer: any) => layer.route)
        .flatMap((layer: any) =>
            Object.keys(layer.route.methods).map((m) => `${m.toUpperCase()} ${base}${String(layer.route.path).replace(/:(\w+)/g, '{$1}')}`)
        );
}

function documented(prefix: string): string[] {
    const paths = openApiDocument('test').paths as Record<string, Record<string, unknown>>;
    return Object.entries(paths)
        .filter(([path]) => path.startsWith(prefix))
        .flatMap(([path, item]) =>
            Object.keys(item)
                .filter((k) => k !== 'parameters')
                .map((m) => `${m.toUpperCase()} ${path}`)
        );
}

describe('OpenAPI description', () => {
    it('describes every TMF620 and TMF674 operation the routers serve, and nothing else', () => {
        expect(documented(BASE_PATH).sort()).toEqual(routesOf(tmf620Router, BASE_PATH).sort());
        expect(documented(BASE_PATH_674).sort()).toEqual(routesOf(tmf674Router, BASE_PATH_674).sort());
    });

    it('is served as OpenAPI 3.1 JSON without sign-in', async () => {
        const res = await request(app).get('/openapi.json');
        expect(res.status).toBe(200);
        expect(res.body.openapi).toBe('3.1.0');
        expect(Object.keys(res.body.paths)).toContain('/api/internal/quote');
    });
});

describe('interactive docs', () => {
    it('serves the page under the strict Content-Security-Policy, with no inline scripts', async () => {
        const res = await request(app).get('/docs/');
        expect(res.status).toBe(200);
        expect(res.headers['content-security-policy']).toContain("script-src 'self'");
        expect(res.text).not.toMatch(/<script(?![^>]*\bsrc=)[^>]*>/);
        expect((await request(app).get('/docs')).headers.location).toBe('/docs/');
    });

    it('serves only the Swagger UI files the page needs', async () => {
        expect((await request(app).get('/docs/swagger-ui/swagger-ui-bundle.js')).status).toBe(200);
        expect((await request(app).get('/docs/swagger-ui/swagger-ui.css')).status).toBe(200);
        expect((await request(app).get('/docs/swagger-ui/index.html')).status).toBe(404);
        expect((await request(app).get('/docs/swagger-ui/package.json')).status).toBe(404);
    });
});
