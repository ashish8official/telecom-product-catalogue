import { Request, Response, Router } from 'express';
import { config } from '../config';
import { pool, withTransaction } from '../db/pool';
import { badRequest, forbidden, notFound, unauthorized } from '../http/errors';
import { logger } from '../http/logger';
import { asyncHandler } from '../http/middleware';
import { DEV_ISSUER, devUsers, recordAudit, signIn, userOperators } from '../services/accessService';
import { authorizationUrl, completeSignIn, newSignInAttempt, OidcError } from './oidc';
import { createSession, endSession, safeReturnPath, saveAttempt, sessionUser, takeAttempt } from './sessions';

/**
 * Console sign-in (docs/access-control.md §7):
 *   GET  /auth/mode        how this server signs people in (public)
 *   GET  /auth/me          the signed-in person and the operators they may use
 *   GET  /auth/login       start signing in with Microsoft Entra ID          (AUTH_MODE=oidc)
 *   GET  /auth/callback    Entra ID returns here                             (AUTH_MODE=oidc)
 *   GET  /auth/dev-users   demo people for "sign in as"                      (AUTH_MODE=dev)
 *   POST /auth/dev-login   sign in as a demo person                          (AUTH_MODE=dev)
 *   POST /auth/logout      sign out
 */
export const authRouter = Router();

const sessionModes = () => config.auth.mode === 'dev' || config.auth.mode === 'oidc';

/** Cross-site request forgery guard for cookie-authenticated writes: a header no cross-site form can send. */
export function requireAppHeader(req: Request): void {
    if (req.header('x-requested-with') !== 'catalogue') throw forbidden('This request must come from the catalogue application');
}

const REASONS: Record<string, string> = {
    NO_ACCESS: 'no_access',
    DISABLED: 'disabled',
    NO_EMAIL: 'no_email',
};

async function finishSignIn(
    req: Request,
    res: Response,
    identity: { issuer: string; subject: string; email: string | null; name: string | null },
    returnTo: string
) {
    const outcome = await withTransaction(async (tx) => {
        const result = await signIn(tx, identity);
        if (result.ok) {
            await createSession(tx, res, result.userId, req.header('user-agent'));
            await recordAudit(tx, {
                tenantId: null,
                actor: { type: 'USER', id: result.userId, label: result.email },
                action: 'auth.signIn',
                after: { provider: identity.issuer === DEV_ISSUER ? 'dev' : 'entra', linked_grants: result.linkedGrants },
                requestId: req.requestId,
            });
        }
        return result;
    });
    if (!outcome.ok) {
        await withTransaction((tx) =>
            recordAudit(tx, {
                tenantId: null,
                actor: { type: 'USER', label: outcome.email || identity.subject },
                action: 'auth.signInDenied',
                after: { reason: outcome.reason },
                requestId: req.requestId,
            })
        );
        return { ok: false as const, reason: REASONS[outcome.reason] };
    }
    return { ok: true as const, returnTo };
}

authRouter.get('/mode', (_req, res) => {
    res.json({
        mode: config.auth.mode,
        apiKeysRequired: config.auth.mode === 'keys',
        signIn: sessionModes(),
        providerName: config.auth.mode === 'oidc' ? config.auth.oidc.providerName : config.auth.mode === 'dev' ? 'demo users' : null,
        readOnly: config.auth.mode === 'demo',
    });
});

authRouter.get(
    '/me',
    asyncHandler(async (req, res) => {
        if (!sessionModes()) throw notFound('Sign-in is not enabled on this server');
        const user = await sessionUser(pool, req);
        if (!user) throw unauthorized('Not signed in');
        res.json({ user: { id: user.userId, email: user.email, name: user.name }, operators: await userOperators(pool, user.userId) });
    })
);

// ---- Microsoft Entra ID ------------------------------------------------------------------------------

authRouter.get(
    '/login',
    asyncHandler(async (req, res) => {
        if (config.auth.mode !== 'oidc') throw notFound('Single sign-on is not enabled on this server');
        const attempt = newSignInAttempt();
        saveAttempt(res, { state: attempt.state, nonce: attempt.nonce, verifier: attempt.verifier, returnTo: safeReturnPath(req.query.returnTo) });
        res.redirect(302, await authorizationUrl(attempt));
    })
);

authRouter.get(
    '/callback',
    asyncHandler(async (req, res) => {
        if (config.auth.mode !== 'oidc') throw notFound('Single sign-on is not enabled on this server');
        const attempt = takeAttempt(req, res);
        const back = (returnTo: string, reason?: string) => res.redirect(302, reason ? `${returnTo.split('#')[0].split('?')[0]}?signin=${reason}` : returnTo);

        if (!attempt) return back('/admin/', 'expired');
        if (typeof req.query.error === 'string') {
            // e.g. access_denied when the person cancels, or the app is not assigned to them in Entra
            logger.info('sign-in refused by identity provider', { requestId: req.requestId, error: req.query.error });
            return back(attempt.returnTo, req.query.error === 'access_denied' ? 'cancelled' : 'provider_error');
        }
        if (typeof req.query.state !== 'string' || req.query.state !== attempt.state) throw badRequest('Sign-in state does not match; please try again');
        if (typeof req.query.code !== 'string' || !req.query.code) throw badRequest('Sign-in code is missing');

        let identity;
        try {
            identity = await completeSignIn(req.query.code, attempt.verifier, attempt.nonce);
        } catch (err) {
            if (err instanceof OidcError) {
                logger.warn('sign-in token rejected', { requestId: req.requestId, reason: err.message });
                return back(attempt.returnTo, 'invalid_token');
            }
            throw err;
        }
        const result = await finishSignIn(req, res, identity, attempt.returnTo);
        return result.ok ? back(result.returnTo) : back(attempt.returnTo, result.reason);
    })
);

// ---- development "sign in as" -------------------------------------------------------------------------

authRouter.get(
    '/dev-users',
    asyncHandler(async (_req, res) => {
        if (config.auth.mode !== 'dev') throw notFound('Demo sign-in is not enabled on this server');
        res.json(await devUsers(pool));
    })
);

authRouter.post(
    '/dev-login',
    asyncHandler(async (req, res) => {
        if (config.auth.mode !== 'dev') throw notFound('Demo sign-in is not enabled on this server');
        requireAppHeader(req);
        const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
        const found = await pool.query('SELECT idp_subject, display_name FROM app_user WHERE idp_issuer = $1 AND email = $2', [DEV_ISSUER, email]);
        if (!found.rows[0]) throw notFound('Demo user');
        const result = await finishSignIn(
            req,
            res,
            { issuer: DEV_ISSUER, subject: found.rows[0].idp_subject, email, name: found.rows[0].display_name },
            '/admin/'
        );
        if (!result.ok) throw forbidden(result.reason === 'disabled' ? 'This person is disabled' : 'This person has no role in any operator');
        res.json({ ok: true });
    })
);

// ---- sign out ---------------------------------------------------------------------------------------------

authRouter.post(
    '/logout',
    asyncHandler(async (req, res) => {
        requireAppHeader(req);
        const user = sessionModes() ? await sessionUser(pool, req) : null;
        await endSession(pool, req, res);
        if (user) {
            await withTransaction((tx) =>
                recordAudit(tx, {
                    tenantId: null,
                    actor: { type: 'USER', id: user.userId, label: user.email },
                    action: 'auth.signOut',
                    requestId: req.requestId,
                })
            );
        }
        res.status(204).end();
    })
);
