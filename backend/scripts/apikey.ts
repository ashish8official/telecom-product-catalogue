/**
 * API keys for systems such as a CRM, from the server (docs/access-control.md §6). Each key belongs to
 * one operator and holds one role; the full key is printed once and stored only as a SHA-256 hash.
 *
 *   npm run apikey:create -- --tenant <operator id> --name "Salesforce CRM" --role viewer [--expires 2027-06-30]
 *   npm run apikey:list   -- --tenant <operator id>
 *   npm run apikey:revoke -- --tenant <operator id> --key <prefix such as pc_live_ab12cd34, or id>
 *
 * Roles: viewer (read and quote), product_manager, pricing_manager, approver, release_manager,
 * finance, operator_admin. Give a system the smallest role it needs. Add --test for the test database.
 * Creating and revoking keys is written to the audit log.
 */
export {}; // a module, so its names do not clash with other scripts

const argv = process.argv.slice(2);
if (argv.includes('--test')) process.env.NODE_ENV = 'test';

function option(name: string): string | undefined {
    const i = argv.indexOf(`--${name}`);
    if (i >= 0) return argv[i + 1];
    const inline = argv.find((a) => a.startsWith(`--${name}=`));
    return inline ? inline.slice(name.length + 3) : undefined;
}

function required(name: string): string {
    const v = option(name);
    if (!v || v.startsWith('--')) throw new Error(`--${name} is required`);
    return v;
}

const day = (d: string | Date | null) => (d ? new Date(d).toISOString().slice(0, 10) : '-');

async function main(): Promise<void> {
    // Imported after NODE_ENV is settled because config reads it at load time.

    const keys = require('../services/apiKeyService') as typeof import('../services/apiKeyService');

    const { pool, closePool } = require('../db/pool') as typeof import('../db/pool');
    const actor = { type: 'SYSTEM' as const, label: `cli:${process.env.USERNAME || process.env.USER || 'server'}` };
    const command = argv[0];
    try {
        if (command === 'create') {
            const expires = option('expires');
            const { key, info } = await keys.createApiKey({
                tenantId: required('tenant'),
                name: required('name'),
                roleCode: required('role'),
                actor,
                expiresAt: expires ? new Date(expires) : null,
            });
            console.log(`Created API key "${info.name}" (${info.prefix}, role ${info.role}, expires ${day(info.expires_at)}).`);
            console.log("\nThe key is shown only now. Store it in the calling system's secret store:\n");
            console.log(`  ${key}\n`);
            console.log('Send it as the x-api-key header (or Authorization: Bearer). Revoke it with npm run apikey:revoke.');
        } else if (command === 'list') {
            const rows = await keys.listApiKeys(pool, required('tenant'));
            if (!rows.length) console.log('No API keys for this operator.');
            for (const k of rows) {
                const expired = k.status === 'ACTIVE' && k.expires_at && new Date(k.expires_at) <= new Date();
                console.log(
                    `${k.prefix.padEnd(18)} ${k.name.padEnd(28)} ${k.role.padEnd(16)} ${(expired ? 'EXPIRED' : k.status).padEnd(8)} ` +
                        `created ${day(k.created_at)}  expires ${day(k.expires_at)}  last used ${day(k.last_used_at)}`
                );
            }
        } else if (command === 'revoke') {
            const k = await keys.revokeApiKey({ tenantId: required('tenant'), key: required('key'), actor });
            console.log(`Revoked ${k.prefix} (${k.name}). Requests with it are refused from now on.`);
        } else {
            throw new Error(
                'usage: apikey.ts <create|list|revoke> --tenant <uuid> [--name <name> --role <code> [--expires <date>]] [--key <prefix or id>] [--test]'
            );
        }
    } finally {
        await closePool();
    }
}

main().catch((err) => {
    console.error(err.message);
    process.exit(1);
});
