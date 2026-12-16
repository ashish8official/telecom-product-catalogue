/**
 * Database CLI.
 *
 *   ts-node scripts/db.ts migrate            apply pending migrations
 *   ts-node scripts/db.ts rollback [n]       revert the last n migrations (default 1)
 *   ts-node scripts/db.ts status             list migrations and whether they are applied
 *   ts-node scripts/db.ts check              read-only readiness report (TLS, poolers, roles, provider data API)
 *   ts-node scripts/db.ts baseline <version> mark migrations up to <version> as applied without running them
 *   ts-node scripts/db.ts seed [--file x.sql] load database/seeds/*.sql (or one file), demo tenants only
 *   ts-node scripts/db.ts test               run database/tests/*.sql, each rolled back afterwards
 *   ts-node scripts/db.ts verify-rollback    up -> down -> up on a throwaway database
 *   ts-node scripts/db.ts reset [--force]    drop, recreate, migrate and seed (local databases only)
 *
 * Add --test to target the isolated test database instead of the configured one.
 */
const args = process.argv.slice(2).filter((a) => a !== '--test');
if (process.argv.includes('--test')) process.env.NODE_ENV = 'test';

// Imported after NODE_ENV is settled because config reads it at load time.
const { config } = require('../config') as typeof import('../config');
const migrator = require('../db/migrator') as typeof import('../db/migrator');
const tasks = require('../db/tasks') as typeof import('../db/tasks');
const hosting = require('../db/hosting') as typeof import('../db/hosting');

/**
 * Empties and rebuilds the configured database: every migration rolled back (each has a rollback, and
 * CI proves they reverse cleanly), applied again, then the demo seed. The database itself is kept, so no
 * right to drop databases is needed. Refused for anything but a local server outside production unless
 * --force is given, so it cannot wipe a hosted database by accident.
 */
async function reset(database: string, log: (m: string) => void): Promise<void> {
    const local = config.db.connection.provider === 'local' || config.db.connection.host === 'postgres'; // 'postgres': the compose service
    if ((!local || config.isProduction) && !process.argv.includes('--force')) {
        throw new Error(
            `Refusing to reset ${database} on ${config.db.connection.host}${config.isProduction ? ' (NODE_ENV=production)' : ''}: ` +
                'db:reset deletes all data and is meant for local development. Add --force if you really mean it.'
        );
    }
    await migrator.ensureDatabase(database);
    const client = await migrator.connect();
    try {
        const applied = (await migrator.appliedMigrations(client)).length;
        if (applied) await migrator.migrateDown(client, applied, log);
        log(`emptied ${database}`);
        await migrator.migrateUp(client, { log });
        await hosting.ensureAppRoleAccess(client, log);
        const files = await tasks.runSeeds(client);
        log(`seeded ${database} from ${files.join(', ')}`);
    } finally {
        await client.end();
    }
}

async function main(): Promise<void> {
    const [command, arg] = args;
    const log = (m: string) => console.log(m);
    const database = config.db.database;

    if (command === 'verify-rollback') {
        await tasks.verifyRollback(log);
        return;
    }
    if (command === 'reset') {
        await reset(database, log);
        return;
    }

    if (command === 'migrate' || command === 'test') {
        if (await migrator.ensureDatabase(database)) log(`created database ${database}`);
    }

    const client = await migrator.connect();
    try {
        switch (command) {
            case 'migrate': {
                const done = await migrator.migrateUp(client, { log });
                log(done.length ? `${done.length} migration(s) applied to ${database}` : `${database} is up to date`);
                // Hosted databases: let the login user switch to the row-level-security role.
                if ((await hosting.ensureAppRoleAccess(client, log)) === 'manual') process.exitCode = 1;
                break;
            }
            case 'check': {
                log(`Checking ${database} (read-only):`);
                const ready = await hosting.checkDatabase(client, log);
                log(ready ? 'Ready.' : 'Not ready: fix the lines marked FIX.');
                if (!ready) process.exitCode = 1;
                break;
            }
            case 'rollback': {
                const done = await migrator.migrateDown(client, arg ? Number.parseInt(arg, 10) : 1, log);
                log(`${done.length} migration(s) reverted on ${database}`);
                break;
            }
            case 'status': {
                for (const row of await migrator.migrationStatus(client)) {
                    log(`${row.applied ? 'applied ' : 'PENDING '} ${row.version}_${row.name}`);
                }
                break;
            }
            case 'baseline': {
                if (!arg) throw new Error('usage: baseline <version>, e.g. baseline 016');
                const done = await migrator.baseline(client, arg, log);
                log(`${done.length} migration(s) recorded as already applied on ${database}`);
                break;
            }
            case 'seed': {
                const fileArg = process.argv.indexOf('--file');
                const files = await tasks.runSeeds(client, fileArg > 0 ? process.argv[fileArg + 1] : undefined);
                log(`seeded ${database} from ${files.join(', ')}`);
                break;
            }
            case 'test': {
                await migrator.migrateUp(client, { log });
                const results = await tasks.runSqlTests(client);
                for (const r of results) log(`${r.ok ? 'PASS' : 'FAIL'} ${r.file}${r.ok ? '' : `\n     ${r.error}`}`);
                const failed = results.filter((r) => !r.ok).length;
                log(`${results.length - failed}/${results.length} SQL test files passed on ${database}`);
                if (failed) process.exitCode = 1;
                break;
            }
            default:
                throw new Error('usage: db.ts <migrate|rollback|status|check|baseline|seed|test|verify-rollback|reset> [--test] [--force]');
        }
    } finally {
        await client.end();
    }
}

main().catch((err) => {
    console.error(err.message);
    process.exit(1);
});
