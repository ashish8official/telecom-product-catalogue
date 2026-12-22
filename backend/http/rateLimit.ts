import { NextFunction, Request, Response } from 'express';
import { AppError } from './errors';
import { metrics } from './metrics';

/**
 * Request rate limits per client IP address (token bucket), checked before authentication so that a
 * flood never reaches the database (docs/operations.md, "Rate limits").
 *
 *   - Keyed by IP, not by API key or session: made-up keys would otherwise each get a fresh allowance.
 *     The IP comes from req.ip, so TRUST_PROXY must describe the proxies in front of the server.
 *   - Kept in memory per server process. With several instances each enforces its own limit; put an
 *     edge or load-balancer limit in front when a hard global limit is needed.
 *   - A limit of 0 turns that limit off.
 */

interface Bucket {
    tokens: number;
    at: number; // ms timestamp of the last refill
}

/** Buckets untouched for this long are full again and are dropped to bound memory. */
const IDLE_MS = 2 * 60_000;
/** Hard cap on tracked clients per limiter; past it the oldest half is dropped. */
const MAX_CLIENTS = 50_000;

export class TokenBucketLimiter {
    private readonly buckets = new Map<string, Bucket>();
    private sweptAt = 0;

    constructor(
        readonly name: string,
        readonly perMinute: number
    ) {}

    /** Takes one token for `client`. Returns 0 when allowed, else the seconds until one is available. */
    take(client: string, now = Date.now()): number {
        if (this.perMinute <= 0) return 0;
        this.sweep(now);
        const ratePerMs = this.perMinute / 60_000;
        const b = this.buckets.get(client) ?? { tokens: this.perMinute, at: now };
        b.tokens = Math.min(this.perMinute, b.tokens + (now - b.at) * ratePerMs);
        b.at = now;
        // Delete and re-insert so the Map's order is least recently used first.
        this.buckets.delete(client);
        this.buckets.set(client, b);
        if (b.tokens >= 1) {
            b.tokens -= 1;
            return 0;
        }
        return Math.max(1, Math.ceil((1 - b.tokens) / ratePerMs / 1000));
    }

    get size(): number {
        return this.buckets.size;
    }

    private sweep(now: number): void {
        if (this.buckets.size > MAX_CLIENTS) {
            let drop = Math.floor(this.buckets.size / 2);
            for (const key of this.buckets.keys()) {
                if (drop-- <= 0) break;
                this.buckets.delete(key);
            }
        }
        if (now - this.sweptAt < IDLE_MS) return;
        this.sweptAt = now;
        for (const [key, b] of this.buckets) {
            if (now - b.at > IDLE_MS) this.buckets.delete(key);
            else break; // least recently used first: the rest are newer
        }
    }
}

/** Express middleware for one limiter. Refusals are 429 with Retry-After, in the mount's error format. */
export function rateLimit(name: string, perMinute: number) {
    const limiter = new TokenBucketLimiter(name, perMinute);
    return (req: Request, res: Response, next: NextFunction): void => {
        if (limiter.perMinute <= 0) return next();
        const client = req.ip || req.socket?.remoteAddress || 'unknown';
        const wait = limiter.take(client);
        if (wait === 0) return next();
        metrics.rateLimited(name);
        res.setHeader('Retry-After', String(wait));
        next(new AppError(429, 'TOO_MANY_REQUESTS', `Too many requests; try again in ${wait} second${wait === 1 ? '' : 's'}`, { limit: name, perMinute }));
    };
}
