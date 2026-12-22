import fs from 'fs';
import os from 'os';
import path from 'path';

/** Configuration rules added for hosted deployments (docs/deploy-vercel.md). */

/** Loads config with these environment variables (undefined removes one), then restores the environment. */
function loadConfig(env: Record<string, string | undefined>) {
    const saved: Record<string, string | undefined> = {};
    for (const [key, value] of Object.entries(env)) {
        saved[key] = process.env[key];
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
    }
    try {
        let config: any;
        jest.isolateModules(() => {
            config = require('../../config').config;
        });
        return config;
    } finally {
        for (const [key, value] of Object.entries(saved)) {
            if (value === undefined) delete process.env[key];
            else process.env[key] = value;
        }
    }
}

/** A production environment that config accepts (production refuses the default AUTH_MODE=open). */
const PRODUCTION = {
    NODE_ENV: 'production',
    AUTH_MODE: 'demo',
    DATABASE_URL: 'postgres://u:p@db.example.com:5432/catalogue',
    DATABASE_URL_UNPOOLED: undefined,
};

describe('AUTH_MODE=demo', () => {
    it('is allowed in production, unlike open and dev', () => {
        expect(loadConfig({ ...PRODUCTION, AUTH_MODE: 'demo' }).auth.mode).toBe('demo');
        expect(() => loadConfig({ ...PRODUCTION, AUTH_MODE: 'open' })).toThrow(/development only/);
        expect(() => loadConfig({ ...PRODUCTION, AUTH_MODE: 'dev' })).toThrow(/development only/);
    });

    it('serves the seeded demo operators by default, or DEMO_TENANT_IDS', () => {
        expect(loadConfig({ AUTH_MODE: 'demo' }).auth.demoTenantIds).toHaveLength(3);
        expect(loadConfig({ AUTH_MODE: 'demo', DEMO_TENANT_IDS: '37000000-0000-4000-A000-000000000000' }).auth.demoTenantIds).toEqual([
            '37000000-0000-4000-a000-000000000000',
        ]);
        expect(() => loadConfig({ AUTH_MODE: 'demo', DEMO_TENANT_IDS: 'india' })).toThrow(/DEMO_TENANT_IDS/);
    });
});

describe('database connection (details in connection.test.ts)', () => {
    it('never uses a transaction pooler, which would break row-level security', () => {
        const neon = loadConfig({ ...PRODUCTION, DATABASE_URL: 'postgres://u:p@ep-cool-1-pooler.eu-central-1.aws.neon.tech/neondb?sslmode=require' });
        expect(neon.db.poolConfig.connectionString).toContain('@ep-cool-1.eu-central-1.aws.neon.tech/');
        expect(() => loadConfig({ ...PRODUCTION, DATABASE_URL: 'postgres://u:p@db.example.com/x?pgbouncer=true' })).toThrow(/transaction pooler/);
    });

    it('prefers DATABASE_URL_UNPOOLED, the direct connection Vercel provides', () => {
        const config = loadConfig({
            ...PRODUCTION,
            DATABASE_URL: 'postgres://u:p@ep-cool-1-pooler.eu-central-1.aws.neon.tech/neondb',
            DATABASE_URL_UNPOOLED: 'postgres://u:p@ep-cool-1.eu-central-1.aws.neon.tech/direct_db',
        });
        expect(config.db.database).toBe('direct_db');
    });

    it('passes TLS to the pool and keeps pools small on serverless platforms', () => {
        const config = loadConfig({ ...PRODUCTION, VERCEL: '1', PGPOOL_MAX: undefined, DATABASE_URL: 'postgres://u:p@ep-x.eu-central-1.aws.neon.tech/neondb' });
        expect(config.db.poolConfig.ssl).toMatchObject({ rejectUnauthorized: true });
        expect(config.db.poolConfig.max).toBe(3);
        expect(loadConfig({ ...PRODUCTION, VERCEL: undefined, PGPOOL_MAX: undefined }).db.poolConfig.max).toBe(10);
    });
});

describe('TRUST_PROXY', () => {
    it('accepts booleans, hop counts and addresses; trusts the Vercel edge by default there', () => {
        expect(loadConfig({ TRUST_PROXY: undefined, VERCEL: undefined }).trustProxy).toBe('loopback');
        expect(loadConfig({ TRUST_PROXY: undefined, VERCEL: '1' }).trustProxy).toBe(true);
        expect(loadConfig({ TRUST_PROXY: '2' }).trustProxy).toBe(2);
        expect(loadConfig({ TRUST_PROXY: 'false' }).trustProxy).toBe(false);
        expect(loadConfig({ TRUST_PROXY: '10.0.0.0/8' }).trustProxy).toBe('10.0.0.0/8');
    });
});

describe('validation (one zod schema, env/variables.ts)', () => {
    const { buildConfig } = require('../../config') as typeof import('../../config');
    const dev = { NODE_ENV: 'development' };

    it('reports every problem at once', () => {
        const r = buildConfig({ ...dev, PORT: 'eighty', PGPOOL_MAX: '0', SESSION_IDLE_MINUTES: '-5', LOG_LEVEL: 'loud', CORS_ORIGINS: 'crm.example.com' });
        expect(r.config).toBeNull();
        expect(r.errors).toEqual(
            expect.arrayContaining([
                'PORT: must be a whole number',
                'PGPOOL_MAX: must be between 1 and 200',
                'SESSION_IDLE_MINUTES: must be between 1 and 1440',
                expect.stringMatching(/^LOG_LEVEL: must be one of/),
                expect.stringMatching(/^CORS_ORIGINS: not an origin/),
            ])
        );
    });

    it('checks rules that involve several variables', () => {
        expect(buildConfig({ NODE_ENV: 'production' }).errors).toContain('AUTH_MODE: required when NODE_ENV=production (oidc, keys or demo)');
        // Managed keys live in the database, so keys mode needs no API_KEYS ...
        expect(buildConfig({ ...dev, AUTH_MODE: 'keys' }).errors).toEqual([]);
        // ... and plain-text API_KEYS are refused in production.
        expect(
            buildConfig({
                NODE_ENV: 'production',
                AUTH_MODE: 'keys',
                API_KEYS: 'a-sufficiently-long-key:37000000-0000-4000-a000-000000000000:reader',
            }).errors.join()
        ).toMatch(/API_KEYS: not allowed when NODE_ENV=production/);
        expect(buildConfig({ ...dev, AUTH_MODE: 'oidc' }).errors.join()).toMatch(/OIDC_CLIENT_ID/);
        expect(buildConfig({ NODE_ENV: 'production', AUTH_MODE: 'demo', DB_APP_ROLE: '' }).errors.join()).toMatch(/DB_APP_ROLE/);
        expect(buildConfig({ ...dev, API_KEYS: 'short:37000000-0000-4000-a000-000000000000' }).errors.join()).not.toMatch(/short/); // keys never echoed
    });

    it('has defaults that match the docs, and dev sign-in for a first run', () => {
        const c = buildConfig(dev).config!;
        expect(c.port).toBe(3000);
        expect(c.auth.mode).toBe('dev');
        expect(c.db.connection.port).toBe(5432);
        expect(buildConfig({ ...dev, API_KEYS: 'a-sufficiently-long-key:37000000-0000-4000-a000-000000000000:reader' }).config!.auth.mode).toBe('keys');
    });

    it('reads secrets from NAME_FILE, never both', () => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'secret-'));
        const file = path.join(dir, 'pgpassword');
        fs.writeFileSync(file, 's3cret\n');
        const r = buildConfig({ ...dev, PGPASSWORD_FILE: file });
        expect(r.config!.db.poolConfig.password).toBe('s3cret');
        expect(r.sources.PGPASSWORD).toBe('file (PGPASSWORD_FILE)');
        expect(buildConfig({ ...dev, PGPASSWORD: 'x', PGPASSWORD_FILE: file }).errors).toContain(
            'PGPASSWORD: set either PGPASSWORD or PGPASSWORD_FILE, not both'
        );
        expect(buildConfig({ ...dev, PGPASSWORD_FILE: path.join(dir, 'missing') }).errors.join()).toMatch(/cannot read/);
        expect(buildConfig({ ...dev, PORT_FILE: file }).errors.join()).toMatch(/only secrets/);
    });

    it('warns about what is worth knowing', () => {
        expect(buildConfig({ ...dev, AUTH_MODE: 'open' }).warnings.join()).toMatch(/AUTH_MODE=open/);
        expect(buildConfig({ ...dev, BASE_URL: 'https://x.example.com' }).warnings.join()).toMatch(/BASE_URL is deprecated/);
        expect(buildConfig({ NODE_ENV: 'production', AUTH_MODE: 'demo' }).warnings.join()).toMatch(/METRICS_TOKEN/);
    });
});

describe('paths', () => {
    it('finds the repository folders from source and compiled code alike', () => {
        const config = loadConfig({});
        expect(fs.existsSync(config.paths.frontend)).toBe(true);
        expect(fs.existsSync(config.paths.migrations)).toBe(true);
        expect(config.version).toMatch(/^\d+\.\d+\.\d+/);
    });
});
