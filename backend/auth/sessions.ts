import crypto from 'crypto';
import { Request, Response } from 'express';
import { config } from '../config';
import type { Db } from '../db/pool';

/**
 * Console sign-in sessions (docs/access-control.md §7). The cookie holds a random id; only its
 * SHA-256 hash is stored, so a database leak does not leak usable sessions.
 */

export const SESSION_COOKIE = 'pc_session';
const ATTEMPT_COOKIE = 'pc_signin';
const ATTEMPT_TTL_S = 10 * 60;

const sha256 = (v: string) => crypto.createHash('sha256').update(v).digest('hex');

export function readCookie(req: Request, name: string): string | undefined {
    const header = req.headers.cookie;
    if (!header) return undefined;
    for (const part of header.split(';')) {
        const i = part.indexOf('=');
        if (i < 0) continue;
        if (part.slice(0, i).trim() === name) {
            try {
                return decodeURIComponent(part.slice(i + 1).trim());
            } catch {
                return undefined;
            }
        }
    }
    return undefined;
}

function cookieOptions(maxAgeMs?: number) {
    return {
        httpOnly: true,
        secure: config.auth.secureCookies,
        sameSite: 'lax' as const,
        path: '/',
        ...(maxAgeMs !== undefined ? { maxAge: maxAgeMs } : {}),
    };
}

// ---- sessions -------------------------------------------------------------------------------------

export interface SessionUser {
    userId: string;
    email: string;
    name: string | null;
}

export async function createSession(db: Db, res: Response, userId: string, userAgent?: string): Promise<void> {
    const id = crypto.randomBytes(32).toString('base64url');
    const absoluteMs = config.auth.absoluteHours * 3600_000;
    await db.query(
        `INSERT INTO user_session (id_hash, user_id, expires_at, user_agent)
         VALUES ($1, $2, NOW() + ($3 || ' milliseconds')::interval, $4)`,
        [sha256(id), userId, String(absoluteMs), (userAgent || '').slice(0, 500) || null]
    );
    // Housekeeping: drop this person's expired sessions.
    await db.query('DELETE FROM user_session WHERE user_id = $1 AND expires_at < NOW()', [userId]);
    res.cookie(SESSION_COOKIE, id, cookieOptions(absoluteMs));
}

/**
 * The signed-in person for this request, or null. Expired, idle or disabled sessions are removed.
 * last_seen_at is refreshed at most once a minute.
 */
export async function sessionUser(db: Db, req: Request): Promise<SessionUser | null> {
    const id = readCookie(req, SESSION_COOKIE);
    if (!id || id.length > 200) return null;
    const hash = sha256(id);
    const res = await db.query(
        `SELECT s.user_id, s.expires_at, s.last_seen_at, u.email, u.display_name, u.status
           FROM user_session s JOIN app_user u ON u.id = s.user_id
          WHERE s.id_hash = $1`,
        [hash]
    );
    const row = res.rows[0];
    if (!row) return null;
    const now = Date.now();
    const idleLimit = config.auth.idleMinutes * 60_000;
    if (row.status !== 'ACTIVE' || new Date(row.expires_at).getTime() <= now || now - new Date(row.last_seen_at).getTime() > idleLimit) {
        await db.query('DELETE FROM user_session WHERE id_hash = $1', [hash]);
        return null;
    }
    if (now - new Date(row.last_seen_at).getTime() > 60_000) {
        await db.query('UPDATE user_session SET last_seen_at = NOW() WHERE id_hash = $1', [hash]);
    }
    return { userId: row.user_id, email: row.email, name: row.display_name };
}

export async function endSession(db: Db, req: Request, res: Response): Promise<void> {
    const id = readCookie(req, SESSION_COOKIE);
    if (id) await db.query('DELETE FROM user_session WHERE id_hash = $1', [sha256(id)]);
    res.clearCookie(SESSION_COOKIE, cookieOptions());
}

// ---- sign-in attempt (state, nonce, PKCE verifier), signed with SESSION_SECRET ------------------------

function sign(payload: string): string {
    return crypto.createHmac('sha256', config.auth.sessionSecret).update(payload).digest('base64url');
}

export function saveAttempt(res: Response, attempt: { state: string; nonce: string; verifier: string; returnTo: string }): void {
    const payload = Buffer.from(JSON.stringify({ ...attempt, exp: Math.floor(Date.now() / 1000) + ATTEMPT_TTL_S })).toString('base64url');
    res.cookie(ATTEMPT_COOKIE, `${payload}.${sign(payload)}`, cookieOptions(ATTEMPT_TTL_S * 1000));
}

/** Reads and clears the sign-in attempt; null when missing, tampered with, or older than 10 minutes. */
export function takeAttempt(req: Request, res: Response): { state: string; nonce: string; verifier: string; returnTo: string } | null {
    const raw = readCookie(req, ATTEMPT_COOKIE);
    res.clearCookie(ATTEMPT_COOKIE, cookieOptions());
    if (!raw) return null;
    const [payload, mac] = raw.split('.');
    if (!payload || !mac) return null;
    const expected = Buffer.from(sign(payload));
    const given = Buffer.from(mac);
    if (expected.length !== given.length || !crypto.timingSafeEqual(expected, given)) return null;
    try {
        const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
        if (typeof data.exp !== 'number' || data.exp < Date.now() / 1000) return null;
        return data;
    } catch {
        return null;
    }
}

/** Only same-site paths may be returned to after sign-in (no open redirects). */
export function safeReturnPath(value: unknown): string {
    const v = typeof value === 'string' ? value : '';
    return /^\/(admin|viewer)\/[\w\-/#?=&.%]*$/.test(v) && !v.startsWith('//') ? v : '/admin/';
}
