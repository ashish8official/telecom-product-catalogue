import fs from 'fs';
import os from 'os';
import path from 'path';
import { detectProvider, resolveConnection } from '../../db/connection';

/** db/connection.ts: one build for local PostgreSQL, Neon, Supabase and other hosted servers. */

const OPTS = { isTest: false, defaultDatabase: 'catalogue_db', defaultPort: 5433 };
const resolve = (env: Record<string, string | undefined>, opts = OPTS) => resolveConnection(env, opts);

describe('which connection string', () => {
    it('prefers the direct-connection names Vercel integrations use', () => {
        const env = {
            POSTGRES_URL: 'postgres://u:p@pooled.example.com/a',
            DATABASE_URL: 'postgres://u:p@db.example.com/b',
            POSTGRES_URL_NON_POOLING: 'postgres://u:p@direct.example.com/c',
        };
        expect(resolve(env)).toMatchObject({ source: 'POSTGRES_URL_NON_POOLING', database: 'c' });
        expect(resolve({ ...env, DATABASE_URL_UNPOOLED: 'postgres://u:p@direct2.example.com/d' })).toMatchObject({
            source: 'DATABASE_URL_UNPOOLED',
            database: 'd',
        });
        expect(resolve({ POSTGRES_URL: 'postgres://u:p@pooled.example.com/a' }).source).toBe('POSTGRES_URL');
    });

    it('falls back to the PG* variables', () => {
        expect(resolve({ PGHOST: 'db.internal', PGPORT: '6000' })).toMatchObject({
            source: null,
            host: 'db.internal',
            port: 6000,
            database: 'catalogue_db',
            ssl: false,
        });
        expect(resolve({})).toMatchObject({ host: 'localhost', port: 5433, provider: 'local' });
    });

    it('uses only TEST_DATABASE_URL in tests, never a configured hosted database', () => {
        const env = { DATABASE_URL: 'postgres://u:p@ep-x.eu-central-1.aws.neon.tech/prod', TEST_DATABASE_URL: 'postgres://u:p@localhost/catalogue_test' };
        expect(resolve(env, { ...OPTS, isTest: true })).toMatchObject({ source: 'TEST_DATABASE_URL', database: 'catalogue_test' });
        expect(resolve({ DATABASE_URL: env.DATABASE_URL }, { ...OPTS, isTest: true, defaultDatabase: 'catalogue_test' })).toMatchObject({
            source: null,
            host: 'localhost',
        });
    });

    it('rejects what is not a PostgreSQL URL', () => {
        expect(() => resolve({ DATABASE_URL: 'not a url' })).toThrow(/not a valid connection URL/);
        expect(() => resolve({ DATABASE_URL: 'mysql://u:p@h/db' })).toThrow(/postgres:\/\//);
    });
});

describe('providers', () => {
    it('recognises Neon, Supabase and local servers', () => {
        expect(detectProvider('ep-cool-1.eu-central-1.aws.neon.tech')).toBe('neon');
        expect(detectProvider('db.abcd.supabase.co')).toBe('supabase');
        expect(detectProvider('aws-0-eu-central-1.pooler.supabase.com')).toBe('supabase');
        expect(detectProvider('localhost')).toBe('local');
        expect(detectProvider('mydb.postgres.database.azure.com')).toBe('other');
    });
});

describe('poolers (row-level security needs a session connection)', () => {
    it('switches a Neon pooled host to its direct host', () => {
        const c = resolve({ DATABASE_URL: 'postgresql://u:p@ep-cool-1-pooler.eu-central-1.aws.neon.tech/neondb?sslmode=require' });
        expect(c.host).toBe('ep-cool-1.eu-central-1.aws.neon.tech');
        expect(c.connectionString).toBe('postgresql://u:p@ep-cool-1.eu-central-1.aws.neon.tech/neondb');
        expect(c.notes.join()).toMatch(/Neon pooled host/);
    });

    it('switches Supabase transaction pooling (6543) to session pooling (5432)', () => {
        const c = resolve({ POSTGRES_URL: 'postgres://postgres.abcd:p@aws-0-eu-central-1.pooler.supabase.com:6543/postgres' });
        expect(c.port).toBe(5432);
        expect(c.notes.join()).toMatch(/session pooler/);
        expect(resolve({ POSTGRES_URL: 'postgres://postgres.abcd:p@aws-0-eu-central-1.pooler.supabase.com:5432/postgres' }).notes).toEqual([]);
    });

    it('refuses a URL marked pgbouncer=true, which cannot be fixed', () => {
        expect(() => resolve({ DATABASE_URL: 'postgres://u:p@db.example.com:6432/x?pgbouncer=true' })).toThrow(/pgbouncer=true/);
    });
});

describe('TLS', () => {
    it('is on and verified for hosted providers by default, off for others unless asked', () => {
        expect(resolve({ DATABASE_URL: 'postgres://u:p@ep-x.eu-central-1.aws.neon.tech/neondb' }).ssl).toEqual({
            rejectUnauthorized: true,
            servername: 'ep-x.eu-central-1.aws.neon.tech',
        });
        expect(resolve({ DATABASE_URL: 'postgres://u:p@db.abcd.supabase.co:5432/postgres' }).sslMode).toBe('verify-full');
        expect(resolve({ DATABASE_URL: 'postgres://u:p@localhost/x' }).ssl).toBe(false);
        expect(resolve({ DATABASE_URL: 'postgres://u:p@db.example.com/x' }).ssl).toBe(false);
        expect(resolve({ DATABASE_URL: 'postgres://u:p@db.example.com/x?sslmode=require' }).ssl).toMatchObject({ rejectUnauthorized: true });
        expect(resolve({ DATABASE_URL: 'postgres://u:p@db.example.com/x', PGSSLMODE: 'require' }).ssl).toMatchObject({ rejectUnauthorized: true });
    });

    it('takes TLS parameters out of the URL so the driver cannot override the CA', () => {
        const c = resolve({ DATABASE_URL: 'postgres://u:p@db.example.com/x?sslmode=require&application_name=app&uselibpqcompat=true' });
        expect(c.connectionString).toBe('postgres://u:p@db.example.com/x?application_name=app');
    });

    it('uses a private CA from DATABASE_CA_CERT (with \\n escapes) or a file', () => {
        const pem = '-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----';
        expect(resolve({ DATABASE_URL: 'postgres://u:p@db.abcd.supabase.co/postgres', DATABASE_CA_CERT: pem.replace(/\n/g, '\\n') }).ssl).toMatchObject({
            ca: pem,
        });

        const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ca-')), 'root.crt');
        fs.writeFileSync(file, pem);
        expect(resolve({ DATABASE_URL: `postgres://u:p@db.example.com/x?sslmode=verify-full&sslrootcert=${encodeURIComponent(file)}` }).ssl).toMatchObject({
            ca: pem,
        });
        expect(resolve({ PGHOST: 'db.example.com', PGSSLMODE: 'verify-full', PGSSLROOTCERT: file }).ssl).toMatchObject({ ca: pem });
        expect(() => resolve({ DATABASE_URL: 'postgres://u:p@db.example.com/x?sslmode=require&sslrootcert=/missing/root.crt' })).toThrow(/CA certificate file/);
    });

    it('allows switching verification off only explicitly, and says so', () => {
        const c = resolve({ DATABASE_URL: 'postgres://u:p@db.abcd.supabase.co/postgres?sslmode=no-verify' });
        expect(c.ssl).toEqual({ rejectUnauthorized: false });
        expect(c.notes.join()).toMatch(/not checked/);
        expect(resolve({ DATABASE_URL: 'postgres://u:p@ep-x.eu-central-1.aws.neon.tech/n?sslmode=disable' }).notes.join()).toMatch(/not encrypted/);
        expect(() => resolve({ DATABASE_URL: 'postgres://u:p@db.example.com/x?sslmode=sometimes' })).toThrow(/not supported/);
    });
});
