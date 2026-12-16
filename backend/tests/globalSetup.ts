export default async function globalSetup(): Promise<void> {
    process.env.NODE_ENV = 'test';

    const { config } = require('../config');

    const migrator = require('../db/migrator');

    const tasks = require('../db/tasks');
    await migrator.ensureDatabase(config.db.database);
    const client = await migrator.connect();
    try {
        await migrator.migrateUp(client);
        await tasks.runSeeds(client);
    } finally {
        await client.end();
    }
}
