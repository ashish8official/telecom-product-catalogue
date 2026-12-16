import crypto from 'crypto';
import { config } from '../config';

/**
 * Minimal OpenID Connect client for the authorization-code flow with PKCE, used with
 * Microsoft Entra ID (docs/access-control.md §7). No dependency: Node's crypto and fetch.
 *
 * Every ID token is verified before use:
 *   - signature with a key from the provider's published JWKS, RS256 only (no "none", no HMAC)
 *   - issuer equals the configured issuer (one Entra tenant), audience equals our client id
 *   - not expired, not issued in the future (2 minutes clock skew), nonce matches this sign-in
 */

const ALLOWED_ALGS = new Set(['RS256']);
const CLOCK_SKEW_S = 120;

interface Discovery {
    issuer: string;
    authorization_endpoint: string;
    token_endpoint: string;
    jwks_uri: string;
    end_session_endpoint?: string;
}

export interface IdentityClaims {
    issuer: string;
    /** Stable, never-reused id of the person (Entra "oid"; falls back to "sub"). */
    subject: string;
    email: string | null;
    name: string | null;
}

export class OidcError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'OidcError';
    }
}

let discoveryCache: { value: Discovery; at: number } | null = null;
let jwksCache: { keys: Map<string, crypto.KeyObject>; at: number } | null = null;
const DISCOVERY_TTL_MS = 24 * 3600_000;
const JWKS_TTL_MS = 3600_000;

async function getJson(url: string): Promise<any> {
    const res = await fetch(url, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(10_000) });
    if (!res.ok) throw new OidcError(`Identity provider returned ${res.status} for ${new URL(url).pathname}`);
    return res.json();
}

export async function discovery(): Promise<Discovery> {
    if (discoveryCache && Date.now() - discoveryCache.at < DISCOVERY_TTL_MS) return discoveryCache.value;
    const doc = await getJson(`${config.auth.oidc.issuer}/.well-known/openid-configuration`);
    if (String(doc.issuer).replace(/\/+$/, '') !== config.auth.oidc.issuer) {
        throw new OidcError('The identity provider reports a different issuer than configured');
    }
    for (const k of ['authorization_endpoint', 'token_endpoint', 'jwks_uri']) {
        if (typeof doc[k] !== 'string' || !doc[k].startsWith('http')) throw new OidcError(`Discovery document is missing ${k}`);
    }
    discoveryCache = { value: doc, at: Date.now() };
    return doc;
}

async function signingKey(kid: string): Promise<crypto.KeyObject> {
    const load = async () => {
        const { jwks_uri } = await discovery();
        const doc = await getJson(jwks_uri);
        const keys = new Map<string, crypto.KeyObject>();
        for (const jwk of doc.keys || []) {
            if (jwk.kty !== 'RSA' || !jwk.kid || (jwk.use && jwk.use !== 'sig')) continue;
            keys.set(jwk.kid, crypto.createPublicKey({ key: { kty: 'RSA', n: jwk.n, e: jwk.e }, format: 'jwk' }));
        }
        jwksCache = { keys, at: Date.now() };
    };
    if (!jwksCache || Date.now() - jwksCache.at > JWKS_TTL_MS) await load();
    // Keys rotate: an unknown kid triggers one refresh.
    if (!jwksCache!.keys.has(kid)) await load();
    const key = jwksCache!.keys.get(kid);
    if (!key) throw new OidcError('The token was signed with an unknown key');
    return key;
}

const b64url = (buf: Buffer) => buf.toString('base64url');

/** Values for one sign-in attempt; kept in a signed cookie until the provider redirects back. */
export function newSignInAttempt() {
    const verifier = b64url(crypto.randomBytes(32));
    return {
        state: b64url(crypto.randomBytes(24)),
        nonce: b64url(crypto.randomBytes(24)),
        verifier,
        challenge: b64url(crypto.createHash('sha256').update(verifier).digest()),
    };
}

export async function authorizationUrl(a: { state: string; nonce: string; challenge: string }): Promise<string> {
    const d = await discovery();
    const url = new URL(d.authorization_endpoint);
    url.search = new URLSearchParams({
        client_id: config.auth.oidc.clientId,
        response_type: 'code',
        redirect_uri: config.auth.oidc.redirectUri,
        response_mode: 'query',
        scope: config.auth.oidc.scopes,
        state: a.state,
        nonce: a.nonce,
        code_challenge: a.challenge,
        code_challenge_method: 'S256',
        prompt: 'select_account',
    }).toString();
    return url.toString();
}

/** Exchanges the authorization code for tokens and returns the verified identity. */
export async function completeSignIn(code: string, verifier: string, expectedNonce: string): Promise<IdentityClaims> {
    const d = await discovery();
    const res = await fetch(d.token_endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
        body: new URLSearchParams({
            grant_type: 'authorization_code',
            code,
            redirect_uri: config.auth.oidc.redirectUri,
            client_id: config.auth.oidc.clientId,
            client_secret: config.auth.oidc.clientSecret,
            code_verifier: verifier,
        }),
        signal: AbortSignal.timeout(10_000),
    });
    const body: any = await res.json().catch(() => ({}));
    if (!res.ok || typeof body.id_token !== 'string') {
        // error_description from the provider is safe to log, never the code or secrets.
        throw new OidcError(`The identity provider refused the sign-in${body.error ? ` (${body.error})` : ''}`);
    }
    return verifyIdToken(body.id_token, expectedNonce);
}

export async function verifyIdToken(token: string, expectedNonce: string): Promise<IdentityClaims> {
    const parts = token.split('.');
    if (parts.length !== 3) throw new OidcError('Malformed ID token');
    let header: any;
    let claims: any;
    try {
        header = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'));
        claims = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
    } catch {
        throw new OidcError('Malformed ID token');
    }
    if (!ALLOWED_ALGS.has(header.alg)) throw new OidcError(`ID token algorithm ${header.alg} is not allowed`);
    if (typeof header.kid !== 'string') throw new OidcError('ID token has no key id');

    const key = await signingKey(header.kid);
    const ok = crypto.verify('RSA-SHA256', Buffer.from(`${parts[0]}.${parts[1]}`), key, Buffer.from(parts[2], 'base64url'));
    if (!ok) throw new OidcError('ID token signature is not valid');

    const now = Math.floor(Date.now() / 1000);
    if (String(claims.iss).replace(/\/+$/, '') !== config.auth.oidc.issuer) throw new OidcError('ID token is from another issuer');
    const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
    if (!aud.includes(config.auth.oidc.clientId)) throw new OidcError('ID token is meant for another application');
    if (aud.length > 1 && claims.azp !== config.auth.oidc.clientId) throw new OidcError('ID token has an unexpected authorized party');
    if (typeof claims.exp !== 'number' || claims.exp + CLOCK_SKEW_S < now) throw new OidcError('ID token has expired');
    if (typeof claims.iat === 'number' && claims.iat - CLOCK_SKEW_S > now) throw new OidcError('ID token is not valid yet');
    if (typeof claims.nbf === 'number' && claims.nbf - CLOCK_SKEW_S > now) throw new OidcError('ID token is not valid yet');
    if (!expectedNonce || claims.nonce !== expectedNonce) throw new OidcError('ID token does not belong to this sign-in');

    const subject = (claims.oid || claims.sub) as string | undefined;
    if (!subject) throw new OidcError('ID token has no subject');
    const rawEmail = (claims.email || claims.preferred_username || '') as string;
    const email = /^[^@\s]+@[^@\s]+$/.test(rawEmail) ? rawEmail.toLowerCase() : null;
    return { issuer: config.auth.oidc.issuer, subject, email, name: claims.name || null };
}

/** Forget cached provider metadata (tests, key rotation). */
export function resetOidcCache(): void {
    discoveryCache = null;
    jwksCache = null;
}
