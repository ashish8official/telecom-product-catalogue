/**
 * Load test for the catalogue API (docs/operations.md §4). Runs the calls a CRM and an Order
 * Management system make most, one after another, against a running server, and fails when a
 * target is missed.
 *
 *   npm run load-test -- --url http://localhost:3000 --key <reader API key>
 *
 * Options (or environment variables):
 *   --url  LOAD_BASE_URL     server to test (never point this at production without agreement)
 *   --key  LOAD_API_KEY      an API key with read and quote permissions (a reader key)
 *   --connections LOAD_CONNECTIONS   concurrent clients (default 25)
 *   --duration    LOAD_DURATION      seconds per scenario (default 20)
 *
 * Only reads and price quotes are sent: nothing is written, so it is safe on a shared database.
 * Start the server under test with RATE_LIMIT_PER_MINUTE=0 and RATE_LIMIT_QUOTE_PER_MINUTE=0, or the
 * rate limits (docs/operations.md §3) will refuse most of the load.
 */
import autocannon from 'autocannon';

function option(name: string, env: string, fallback?: string): string {
    const i = process.argv.indexOf(`--${name}`);
    const value = i >= 0 ? process.argv[i + 1] : (process.env[env] ?? fallback);
    if (value === undefined) {
        console.error(`Missing --${name} (or ${env})`);
        process.exit(2);
    }
    return value;
}

const base = option('url', 'LOAD_BASE_URL', 'http://localhost:3000').replace(/\/+$/, '');
const key = option('key', 'LOAD_API_KEY');
const connections = Number(option('connections', 'LOAD_CONNECTIONS', '25'));
const duration = Number(option('duration', 'LOAD_DURATION', '20'));
const headers = { 'x-api-key': key, 'content-type': 'application/json' };

interface Scenario {
    name: string;
    /** Response-time target for 97.5% of requests, in milliseconds. */
    p975TargetMs: number;
    requests: { method: 'GET' | 'POST'; path: string; body?: string }[];
}

async function get(path: string) {
    const res = await fetch(base + path, { headers });
    if (!res.ok) throw new Error(`${path}: ${res.status} ${await res.text()}`);
    return res.json() as Promise<any>;
}

/** Finds real offerings and priced markets to call, so the test exercises realistic data. */
async function discover(): Promise<Scenario[]> {
    const offerings: { id: string }[] = await get('/productCatalogManagement/v5/productOffering?limit=50&fields=id');
    if (!offerings.length) throw new Error('No released offerings to test against: load a seed or release a version first');
    const quotes: { offering_id: string; market_id: string }[] = [];
    for (const o of offerings.slice(0, 20)) {
        const detail = await get(`/api/internal/offerings/${o.id}`);
        for (const r of detail.rates ?? []) quotes.push({ offering_id: o.id, market_id: r.market_id });
    }
    const T = '/productCatalogManagement/v5';
    return [
        { name: 'TMF620 list offerings (CRM browse)', p975TargetMs: 300, requests: [{ method: 'GET', path: `${T}/productOffering?limit=20` }] },
        {
            name: 'TMF620 get one offering (order capture)',
            p975TargetMs: 200,
            requests: offerings.map((o) => ({ method: 'GET' as const, path: `${T}/productOffering/${o.id}` })),
        },
        { name: 'TMF620 list prices', p975TargetMs: 300, requests: [{ method: 'GET', path: `${T}/productOfferingPrice?limit=20` }] },
        {
            name: 'Price quote (order validation)',
            p975TargetMs: 400,
            requests: (quotes.length ? quotes : [{ offering_id: offerings[0].id, market_id: offerings[0].id }]).map((q) => ({
                method: 'POST' as const,
                path: '/api/internal/quote',
                body: JSON.stringify(q),
            })),
        },
    ];
}

function run(s: Scenario): Promise<autocannon.Result> {
    return new Promise((resolve, reject) => {
        autocannon(
            {
                url: base,
                connections,
                duration,
                headers,
                requests: s.requests.map((r) => ({ method: r.method, path: r.path, body: r.body, headers })),
            },
            (err, result) => (err ? reject(err) : resolve(result))
        );
    });
}

async function main() {
    const ready = await fetch(`${base}/ready`).catch(() => null);
    if (!ready?.ok) throw new Error(`${base} is not ready (is the server running?)`);
    const scenarios = await discover();
    console.log(`Load test: ${base}, ${connections} concurrent clients, ${duration}s per scenario\n`);
    const rows: string[][] = [];
    let failed = false;
    for (const s of scenarios) {
        process.stdout.write(`  running: ${s.name} … `);
        const r = await run(s);
        const errors = r.errors + r.timeouts + r.non2xx;
        const ok = errors === 0 && r.latency.p97_5 <= s.p975TargetMs;
        failed ||= !ok;
        console.log(ok ? 'ok' : 'MISSED TARGET');
        rows.push([
            s.name,
            String(Math.round(r.requests.average)),
            String(r.latency.p50),
            String(r.latency.p90),
            String(r.latency.p97_5),
            String(r.latency.p99),
            `≤ ${s.p975TargetMs}`,
            String(errors),
            ok ? 'pass' : 'FAIL',
        ]);
    }
    const head = ['Scenario', 'req/s', 'p50 ms', 'p90 ms', 'p97.5 ms', 'p99 ms', 'target p97.5', 'errors', 'result'];
    console.log('\n| ' + head.join(' | ') + ' |\n|' + head.map(() => '---').join('|') + '|');
    for (const row of rows) console.log('| ' + row.join(' | ') + ' |');
    process.exit(failed ? 1 : 0);
}

main().catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(2);
});
