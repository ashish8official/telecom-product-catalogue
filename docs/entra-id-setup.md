# Signing in with Microsoft Entra ID

The admin console and viewer can sign people in with their Microsoft work accounts. This works on the **Entra ID Free** tier, which every Microsoft 365 or Azure tenant has. The design is in [access-control.md](access-control.md) §7.

Entra ID only answers *who is this person*. *What they may do* is decided in the catalogue: roles are granted per operator with `npm run access:grant`. Nobody gets access just because they have a Microsoft account.

## 1. Register the application (once, about 5 minutes)

In the [Microsoft Entra admin center](https://entra.microsoft.com):

1. **Identity → Applications → App registrations → New registration**
   - Name: `Product Catalogue`
   - Supported account types: **Accounts in this organizational directory only** (single tenant)
   - Redirect URI: platform **Web**, value `https://<your host>/auth/callback`
     (for a local trial: `http://localhost:3000/auth/callback`)
2. On the app's **Overview** page, copy the **Application (client) ID** and the **Directory (tenant) ID**.
3. **Certificates & secrets → Client secrets → New client secret**. Copy the **Value** now, because it is shown only once. Note its expiry date and renew it before then.
4. **Token configuration → Add optional claim → ID → `email`**. This is recommended: without it, the sign-in name (`preferred_username`) is used as the email.
5. Optional, to limit who can even attempt to sign in: **Enterprise applications → Product Catalogue → Properties → Assignment required = Yes**, then add people under **Users and groups**. Assigning individual users works on the Free tier; assigning groups needs P1.

No API permissions beyond the default `User.Read` are needed. The catalogue does not call Microsoft Graph.

## 2. Configure the server

In `backend/.env`, which is never committed:

```ini
AUTH_MODE=oidc
ENTRA_TENANT_ID=<Directory (tenant) ID>
OIDC_CLIENT_ID=<Application (client) ID>
OIDC_CLIENT_SECRET=<client secret value>
OIDC_REDIRECT_URI=https://<your host>/auth/callback
SESSION_SECRET=<at least 32 random characters>
```

To generate a session secret:

```powershell
node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"
```

Optional settings: `SESSION_IDLE_MINUTES` (default 30) and `SESSION_ABSOLUTE_HOURS` (default 12).

In production (`NODE_ENV=production`) the server refuses to start without all of these, and the redirect URI must use https.

## 3. Give the first person access

Roles are granted by email, before the person has ever signed in. The role attaches to them on their first sign-in.

```powershell
npm --prefix backend run access:grant -- --tenant 37000000-0000-4000-a000-000000000000 --email you@company.com --role operator_admin
```

Run `npm --prefix backend run access:list -- --tenant <operator id>` to see who has what.

## 4. Try it

Restart the server and open `/admin/`. Then:

1. Choose **Sign in with Microsoft** and sign in.
2. Pick the operator in the top-right account menu.

If something goes wrong, the sign-in page says why:

| Message | Cause |
|---|---|
| *Your account has no access to the catalogue yet* | No role was granted to that email, or the email in the token differs from the one granted. Check `access:list`. |
| *Sign-in could not be verified* | The client ID, tenant ID or secret is wrong, or the server clock is more than 2 minutes off. The server log says which check failed. |
| *The sign-in service reported a problem* | Entra ID returned an error, often a redirect URI mismatch. It must match exactly, including `http`/`https` and the port. |

## Without Entra ID

For local development, `AUTH_MODE=dev` offers a "sign in as" list of demo people with different roles:

```powershell
npm --prefix backend run db:seed -- --file 018_demo_users.sql
```

This loads the demo people and adds nothing else. Dev mode cannot be enabled in production.
