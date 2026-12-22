import { app } from './app';
import { config } from './config';
import { closePool, loginWarnings, pingDatabase } from './db/pool';
import { logger } from './http/logger';
import { logStartup } from './startup';

async function start(): Promise<void> {
    logStartup();
    try {
        await pingDatabase();
    } catch (err: any) {
        logger.error('database unreachable at startup', { error: err.message, database: config.db.database });
        process.exit(1);
    }
    for (const warning of await loginWarnings().catch(() => [])) logger.warn(warning);

    const server = app.listen(config.port, () => {
        logger.info('product catalogue listening', {
            port: config.port,
            admin: `http://localhost:${config.port}/admin/`,
            viewer: `http://localhost:${config.port}/viewer/`,
            apiDocs: `http://localhost:${config.port}/docs/`,
        });
    });

    server.on('error', (err: NodeJS.ErrnoException) => {
        logger.error(err.code === 'EADDRINUSE' ? `port ${config.port} is already in use` : 'server failed to start', { error: err.message });
        process.exit(1);
    });

    let stopping = false;
    const shutdown = (signal: string) => {
        if (stopping) return;
        stopping = true;
        logger.info('shutting down', { signal });
        server.close(async () => {
            await closePool();
            process.exit(0);
        });
        setTimeout(() => process.exit(1), 10_000).unref();
    };
    process.on('SIGTERM', () => shutdown('SIGTERM'));
    process.on('SIGINT', () => shutdown('SIGINT'));
}

void start();
