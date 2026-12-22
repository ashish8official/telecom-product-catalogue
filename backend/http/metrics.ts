import { monitorEventLoopDelay } from 'perf_hooks';

/**
 * Operational metrics in the Prometheus text format (docs/operations.md). No dependency: a few
 * counters and histograms kept in memory per process, read by a Prometheus server from /metrics.
 * Labels are kept to a small fixed set (route patterns, not URLs) so the series count stays bounded.
 */

const HTTP_BUCKETS = [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10];
const DB_BUCKETS = [0.001, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5];

class Histogram {
    private readonly series = new Map<string, { labels: Record<string, string>; counts: number[]; sum: number; count: number }>();
    constructor(
        readonly name: string,
        readonly help: string,
        private readonly buckets: number[]
    ) {}

    observe(labels: Record<string, string>, seconds: number): void {
        const key = JSON.stringify(labels);
        let s = this.series.get(key);
        if (!s) {
            s = { labels, counts: this.buckets.map(() => 0), sum: 0, count: 0 };
            this.series.set(key, s);
        }
        this.buckets.forEach((b, i) => {
            if (seconds <= b) s!.counts[i] += 1;
        });
        s.sum += seconds;
        s.count += 1;
    }

    render(): string[] {
        const out = [`# HELP ${this.name} ${this.help}`, `# TYPE ${this.name} histogram`];
        for (const s of this.series.values()) {
            this.buckets.forEach((b, i) => out.push(`${this.name}_bucket${fmt({ ...s.labels, le: String(b) })} ${s.counts[i]}`));
            out.push(`${this.name}_bucket${fmt({ ...s.labels, le: '+Inf' })} ${s.count}`);
            out.push(`${this.name}_sum${fmt(s.labels)} ${round(s.sum)}`);
            out.push(`${this.name}_count${fmt(s.labels)} ${s.count}`);
        }
        return out;
    }
}

class Counter {
    private readonly series = new Map<string, { labels: Record<string, string>; value: number }>();
    constructor(
        readonly name: string,
        readonly help: string
    ) {}

    inc(labels: Record<string, string> = {}, by = 1): void {
        const key = JSON.stringify(labels);
        const s = this.series.get(key) ?? { labels, value: 0 };
        s.value += by;
        this.series.set(key, s);
    }

    render(): string[] {
        const out = [`# HELP ${this.name} ${this.help}`, `# TYPE ${this.name} counter`];
        for (const s of this.series.values()) out.push(`${this.name}${fmt(s.labels)} ${s.value}`);
        return out;
    }
}

const round = (n: number) => Math.round(n * 1e6) / 1e6;
const escape = (v: string) => v.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n');
function fmt(labels: Record<string, string>): string {
    const parts = Object.entries(labels).map(([k, v]) => `${k}="${escape(v)}"`);
    return parts.length ? `{${parts.join(',')}}` : '';
}

const httpDuration = new Histogram('catalogue_http_request_duration_seconds', 'Time to answer an HTTP request.', HTTP_BUCKETS);
const httpRequests = new Counter('catalogue_http_requests_total', 'HTTP requests answered, by route and status.');
const dbDuration = new Histogram('catalogue_db_query_duration_seconds', 'Time taken by database queries.', DB_BUCKETS);
const dbErrors = new Counter('catalogue_db_query_errors_total', 'Database queries that failed.');
const slowQueries = new Counter('catalogue_db_slow_queries_total', 'Database queries slower than LOG_SLOW_QUERY_MS.');
const accessDenied = new Counter('catalogue_access_denied_total', 'Requests refused for authentication (401) or permission (403).');
const rateLimited = new Counter('catalogue_rate_limited_total', 'Requests refused with 429 because a client went over a rate limit, by limit.');

const loopDelay = monitorEventLoopDelay({ resolution: 20 });
loopDelay.enable();
const startedAt = Date.now();

export const metrics = {
    /** `route` is the matched route pattern, e.g. "/api/internal/offerings/:id", never the raw URL. */
    httpRequest(method: string, route: string, status: number, seconds: number): void {
        const statusClass = `${Math.floor(status / 100)}xx`;
        httpRequests.inc({ method, route, status: String(status) });
        httpDuration.observe({ method, route, status_class: statusClass }, seconds);
        if (status === 401 || status === 403) accessDenied.inc({ status: String(status) });
    },
    rateLimited(limit: string): void {
        rateLimited.inc({ limit });
    },
    dbQuery(seconds: number, failed: boolean, slow: boolean): void {
        dbDuration.observe({}, seconds);
        if (failed) dbErrors.inc();
        if (slow) slowQueries.inc();
    },
    render(pool: { totalCount: number; idleCount: number; waitingCount: number; options: { max?: number } }, databaseUp: number): string {
        const mem = process.memoryUsage();
        const gauge = (name: string, help: string, value: number) => [`# HELP ${name} ${help}`, `# TYPE ${name} gauge`, `${name} ${round(value)}`];
        const lines = [
            ...httpRequests.render(),
            ...httpDuration.render(),
            ...dbDuration.render(),
            ...dbErrors.render(),
            ...slowQueries.render(),
            ...accessDenied.render(),
            ...rateLimited.render(),
            ...gauge('catalogue_database_up', '1 when the API can reach PostgreSQL, 0 when it cannot.', databaseUp),
            ...gauge('catalogue_db_pool_connections', 'Database connections open in the pool.', pool.totalCount),
            ...gauge('catalogue_db_pool_idle_connections', 'Open database connections not in use.', pool.idleCount),
            ...gauge('catalogue_db_pool_waiting_requests', 'Requests waiting for a free database connection.', pool.waitingCount),
            ...gauge('catalogue_db_pool_max_connections', 'Largest number of connections the pool may open (PGPOOL_MAX).', pool.options.max ?? 10),
            ...gauge('catalogue_process_resident_memory_bytes', 'Memory used by the process.', mem.rss),
            ...gauge('catalogue_process_heap_used_bytes', 'JavaScript heap in use.', mem.heapUsed),
            ...gauge('catalogue_event_loop_delay_p99_seconds', 'Event loop delay, 99th percentile since the last scrape.', loopDelay.percentile(99) / 1e9),
            ...gauge('catalogue_process_uptime_seconds', 'Seconds since the process started.', (Date.now() - startedAt) / 1000),
        ];
        loopDelay.reset();
        return lines.join('\n') + '\n';
    },
};
