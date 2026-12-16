/* eslint-disable no-console */
/**
 * Access-control administration from the server (docs/access-control.md §7, "First administrator").
 * There are no default passwords and no sign-up page: the first operator admin is granted here.
 *
 *   npm run access:grant  -- --email you@company.com --tenant <operator id> --role operator_admin
 *   npm run access:revoke -- --email you@company.com --tenant <operator id> --role operator_admin
 *   npm run access:list   -- --tenant <operator id>
 *
 * Add --test to target the isolated test database. Every grant and revoke is written to the audit log.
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

async function main(): Promise<void> {
    // Imported after NODE_ENV is settled because config reads it at load time.
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const access = require('../services/accessService') as typeof import('../services/accessService');
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { pool, closePool } = require('../db/pool') as typeof import('../db/pool');
    const actor = { type: 'SYSTEM' as const, label: `cli:${process.env.USERNAME || process.env.USER || 'server'}` };
    const command = argv[0];
    try {
        if (command === 'grant') {
            const expires = option('expires');
            const r = await access.grantRole({
                tenantId: required('tenant'),
                email: required('email'),
                roleCode: required('role'),
                actor,
                expiresAt: expires ? new Date(expires) : null,
            });
            console.log(
                r.status === 'ALREADY_GRANTED'
                    ? `${required('email')} already has ${r.roleCode}; nothing changed.`
                    : `Granted ${r.roleCode} to ${required('email')}.${r.pending ? ' It applies from their first sign-in.' : ''}`
            );
        } else if (command === 'revoke') {
            const removed = await access.revokeRole({ tenantId: required('tenant'), email: required('email'), roleCode: required('role'), actor });
            console.log(removed ? `Revoked ${required('role')} from ${required('email')}.` : `${required('email')} did not have ${required('role')}; nothing changed.`);
        } else if (command === 'list') {
            const overview = await access.listAccess(pool, required('tenant'));
            console.log('Roles');
            for (const r of overview.roles) console.log(`  ${r.code.padEnd(18)} ${r.permissions.join(', ')}`);
            console.log('\nPeople');
            if (!overview.members.length) console.log('  (nobody yet)');
            for (const m of overview.members) console.log(`  ${m.email.padEnd(32)} ${m.roles.join(', ')}${m.pending ? '  [waiting for first sign-in]' : ''}`);
        } else {
            throw new Error('usage: access.ts <grant|revoke|list> --tenant <uuid> [--email <email> --role <code> [--expires <ISO date>]] [--test]');
        }
    } finally {
        await closePool();
    }
}

main().catch((err) => {
    console.error(err.message);
    process.exit(1);
});
