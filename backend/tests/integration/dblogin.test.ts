import { closePool, loginWarnings, pool } from '../../db/pool';

/** The startup check of the API's database login (docs/operations.md §1, "Database logins"). */

afterAll(closePool);

describe('database login check', () => {
    it('warns about a superuser login in production only', async () => {
        // The test suite connects as the owner, a superuser on development servers.
        const su = (await pool.query('SELECT rolsuper FROM pg_roles WHERE rolname = current_user')).rows[0].rolsuper;
        if (!su) return; // a CI server with a non-superuser owner has nothing to check here
        expect(await loginWarnings(pool, false)).toEqual([]);
        const warnings = await loginWarnings(pool, true);
        expect(warnings).toHaveLength(1);
        expect(warnings[0]).toMatch(/superuser/);
    });

    it('warns when the login cannot bypass row-level security for the pre-operator lookups', async () => {
        const client = await pool.connect();
        try {
            await client.query('SET ROLE catalogue_app'); // inherits itself, no BYPASSRLS, not a superuser
            const warnings = await loginWarnings(client, true);
            expect(warnings).toEqual([expect.stringMatching(/lacks BYPASSRLS/)]);
        } finally {
            await client.query('RESET ROLE');
            client.release();
        }
    });
});
