import path from 'path';
import { config, configEnvFiles, configWarnings } from './config';
import { logger } from './http/logger';

let logged = false;

/**
 * One line saying how this instance is configured, then one warning per thing worth knowing
 * (configWarnings). Called by server.ts and by the Vercel entry point; logs only once per process.
 * Never includes secrets.
 */
export function logStartup(): void {
    if (logged) return;
    logged = true;
    const c = config.db.connection;
    logger.info('product catalogue starting', {
        version: config.version,
        nodeEnv: config.env,
        authMode: config.auth.mode,
        apiKeys: config.apiKeys.size,
        configFrom: configEnvFiles.length ? ['environment', ...configEnvFiles.map((f) => path.relative(process.cwd(), f) || f)] : ['environment'],
        database: `${c.host}:${c.port}/${c.database}`,
        databaseProvider: c.provider,
        databaseUrlFrom: c.source ?? 'PGHOST/PGPORT/…',
        tls: c.sslMode,
        dbRole: config.db.appRole || '(none: row-level security not applied)',
        poolMax: config.db.poolConfig.max,
    });
    for (const warning of configWarnings) logger.warn('configuration', { note: warning });
}
