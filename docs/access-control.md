# Access Control: Users, Roles and Permissions

> **Status: APPROVED (2026-12-16) with the recommended defaults in §12.** Phases 1 (model, migration `021_access_control`), 2 (sign-in), 3 (enforcement) and 4 (audit trail and four-eyes, migration `022_audit_trail`) are implemented; in phase 5, managed API keys are implemented and the administration pages are pending. D3: Microsoft Entra ID (Free tier).

## 1. Why

Today the catalogue has only API keys, each tied to one operator (tenant) with one of two levels:
- **admin:** can change anything;
- **reader:** read only.

In development there is no login at all. As a result:

- anyone with an admin key can price, approve and release, with no separation of duties;
- nothing records **who** changed **what**, so a price change cannot be traced back to a person;
- people and systems (CRM, order management) share the same kind of credential;
- removing someone's access means rotating a shared key.

## 2. Goals and non-goals

**Goals**
1. Named users who sign in, each with roles **per operator** (tenant).
2. Roles made of fine-grained permissions; every API call checked against them on the server.
3. Machine clients (CRM, OM, billing) with their own revocable, role-bound API keys.
4. A tamper-evident audit log of every change.
5. **Four-eyes approval**: whoever changed a version cannot approve it.

**Non-goals for this phase**
- Storing passwords. Identity comes from the company's single sign-on (SSO).
- Market-level permissions, such as "may only price Delhi". Planned for phase 2 (§10).
- Creating and deleting operators (tenants) from the UI.

## 3. Principles

| Principle | Consequence |
|---|---|
| **Identity is not ours to store** | Sign-in through OpenID Connect (Microsoft Entra ID, Okta, Keycloak, Google…). The catalogue stores who a person is (issuer + subject) and their roles, never a password. |
| **Deny by default** | Every endpoint declares the permission it needs. An endpoint without one is refused, and a test fails the build if any route lacks it. |
| **Enforced on the server** | Checks run in the API and service layer. The UI only hides what you cannot do, for convenience. |
| **Least privilege, per operator** | Roles are granted per operator: a person can be *Pricing manager* for India and *Viewer* for Africa. |
| **Permissions in code, roles in data** | Permission codes are fixed and versioned with the code that checks them. Roles are configurable bundles of them. |
| **Every change is attributable** | Each write is recorded with its actor in the same database transaction as the change itself. |
| **Machines are not people** | Systems use API keys bound to a role; people use SSO sessions. Each can be revoked on its own. |

## 4. Permissions

Fixed codes, defined in code and stored in the `permission` reference table (like `currency_master`), so that role grants can be checked by foreign key.

| Code | Allows |
|---|---|
| `catalogue.read` | Read everything in the operator's catalogue (admin console and TMF APIs) |
| `quote.run` | Run the price simulator / quote endpoint |
| `catalogue.manage` | Create catalogues and versions, clone, delete drafts |
| `offering.edit` | Create, edit and delete offerings in drafts, with their charges, services, availability, combination rules, eligibility links and categories |
| `price.edit` | Set and remove prices (`offering_rate`) in drafts |
| `specialPrice.manage` | Create, end and delete special prices (`price_override`) |
| `version.approve` | Approve a draft version |
| `version.release` | Release an approved version |
| `version.retire` | Retire a version |
| `productSpec.manage` | Products, charges and network services |
| `market.manage` | Markets and currencies |
| `policy.manage` | Eligibility templates and rules |
| `finance.manage` | Taxes, GL accounts and their links to charges |
| `category.manage` | Categories |
| `audit.read` | Read the audit log |
| `user.manage` | Grant and revoke roles for this operator |
| `apiClient.manage` | Create, rotate and revoke API keys for this operator |

## 5. Standard roles

Created for every operator by the migration (and for new operators by the seed). Each operator may also define its own roles from the same permissions (see decision D2).

| Permission | Viewer | Product manager | Pricing manager | Approver | Release manager | Finance | Operator admin |
|---|:-:|:-:|:-:|:-:|:-:|:-:|:-:|
| `catalogue.read` | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `quote.run` | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `catalogue.manage` | | ✓ | | | | | ✓ |
| `offering.edit` | | ✓ | | | | | |
| `price.edit` | | | ✓ | | | | |
| `specialPrice.manage` | | | ✓ | | | | |
| `version.approve` | | | | ✓ | | | |
| `version.release` | | | | | ✓ | | |
| `version.retire` | | | | | ✓ | | |
| `productSpec.manage` | | ✓ | | | | | |
| `market.manage` | | | | | | | ✓ |
| `policy.manage` | | ✓ | | | | | |
| `finance.manage` | | | | | | ✓ | |
| `category.manage` | | ✓ | | | | | |
| `audit.read` | ✓ | | | ✓ | ✓ | ✓ | ✓ |
| `user.manage` | | | | | | | ✓ |
| `apiClient.manage` | | | | | | | ✓ |

A person can hold several roles; their permissions are the union.

- **Operator admin** deliberately has no `offering.edit`, `price.edit` or `version.approve`. An administrator manages access, not prices; if one person needs both, they hold both roles, which is visible in the audit log.
- **API client roles.** Typical machine roles are *Catalogue reader* (`catalogue.read`) for a CRM and *Catalogue writer* (`catalogue.read`, `offering.edit`, `productSpec.manage`) for a system that creates offerings over TMF620.

## 6. Data model (proposed tables)

Summary here; full definitions in [domain-model.md, Section D](domain-model.md#section-d--access-control-migration-021).

```
app_user (global) ──< user_role >── role ──< role_permission >── permission (global)
                          │           │
                       tenant_id   tenant_id
api_client ──> role                       audit_event (append-only)
user_session ──> app_user
```

| Table | Scope | Purpose |
|---|---|---|
| `permission` | global reference data | The fixed permission codes |
| `app_user` | **global** | One row per person, identified by SSO issuer + subject. Not tenant-scoped, because one person may work for several operators (see decision D1). |
| `role` | tenant | A named bundle of permissions; `is_standard` marks the built-in roles |
| `role_permission` | tenant | Which permissions a role has |
| `user_role` | tenant | Which roles a person has in an operator; who granted it; optional expiry |
| `api_client` | tenant | A machine client: name, role, **hash** of its key (never the key), prefix for identification, status, expiry, last use |
| `user_session` | global | Sign-in sessions for the admin console: hashed session id, user, expiry, last seen |
| `audit_event` | tenant | Append-only record: when, actor (user / API client / system), action, entity, version, before and after values, request id |

**Two exceptions to "tenant_id on every table"** (AGENTS.md principle 9) need explicit approval:
- `permission` is global reference data, like `currency_master`.
- `app_user` and `user_session` describe people, not catalogue content. Every tenant-specific fact about a person (their roles) lives in `user_role`, which is tenant-scoped.

**No changes to existing catalogue tables.** "Who changed this version" is derived from `audit_event`.

## 7. Authentication

### Admin console (people)

1. The user opens `/admin/`. Without a session, they are sent to the company SSO (OpenID Connect authorization code flow with PKCE; the API is the confidential client).
2. After sign-in, the API finds or creates the `app_user` by issuer + subject, and refuses users without any role.
3. A session is created: an HttpOnly, Secure, SameSite=Lax cookie holding a random id. Only its hash is stored in `user_session`. Idle timeout 30 minutes, absolute timeout 12 hours (configurable).
4. The user picks an operator among those where they have roles. The `x-tenant-id` header is then **checked against their roles**, no longer trusted.
5. Writes also require a custom request header, which the console sends and a cross-site form cannot (protection against cross-site request forgery).
6. Signing out deletes the session. Disabling a user or revoking their last role ends their sessions immediately.

### APIs (systems)

- **Implemented (managed keys, `services/apiKeyService.ts`):** keys are created on the server, shown **once**, and stored only as a SHA-256 hash in `api_client`. A prefix such as `pc_live_3fa2b7c1` identifies them in lists, logs and the audit trail.

  ```bash
  npm run apikey:create -- --tenant <operator id> --name "Salesforce CRM" --role viewer [--expires 2027-06-30]
  npm run apikey:list   -- --tenant <operator id>
  npm run apikey:revoke -- --tenant <operator id> --key pc_live_3fa2b7c1
  ```

- Each key is bound to one operator and **one of its roles** (give a system the smallest role it needs: `viewer` reads and quotes only). It has an optional expiry and is revoked on its own, effective on the next request. Rotation without downtime: create a new key, switch the client over, revoke the old key.
- Creating and revoking keys is written to the audit log (name, prefix, role; never the key or its hash). Changes made with a key are attributed to it by name and prefix. Using a key is not audited, but the key keeps its last use (to the minute).
- A console page for keys comes with phase 5; until then the commands above are the way to manage them.
- **`API_KEYS` is for development and tests only** and is refused when `NODE_ENV=production`: it holds usable keys in plain text. A `reader` key there has the *Viewer* permissions and an `admin` key every permission.

### Development

`AUTH_MODE=dev` shows a "sign in as" list of seeded demo users instead of SSO. It is refused when `NODE_ENV=production`, just like today's header mode.

### Implementation (phase 2)

| `AUTH_MODE` | People (console) | Systems | Allowed in production |
|---|---|---|---|
| `open` (opt-in) | no sign-in, `x-tenant-id` trusted | API keys if configured | no |
| `keys` (default with `API_KEYS`) | API key in the console | API keys | yes |
| `dev` (default without `API_KEYS`) | "sign in as" a demo person (`database/seeds/018_demo_users.sql`) | API keys | no |
| `oidc` | Microsoft Entra ID; see [entra-id-setup.md](entra-id-setup.md) | API keys | yes |
| `demo` | no sign-in; `x-tenant-id` must name a demo operator (`DEMO_TENANT_IDS`, default the three seeded ones); only `catalogue.read` and `quote.run`, so every write is refused | API keys if configured | yes, for a public read-only demo on a demo database ([deploy-vercel.md](deploy-vercel.md)) |

- Endpoints: `GET /auth/mode`, `GET /auth/me`, `GET /auth/login`, `GET /auth/callback`, `GET /auth/dev-users`, `POST /auth/dev-login`, `POST /auth/logout` (`backend/auth/routes.ts`).
- The OpenID Connect client (`backend/auth/oidc.ts`) has no third-party dependency. It verifies RS256 signatures against the provider's published keys, and checks the issuer, audience, expiry, nonce and PKCE.
- A person is identified by issuer + Entra object id (`oid`). Their email is used only to claim roles granted before their first sign-in.
- Session cookie `pc_session` (HttpOnly, SameSite=Lax, Secure over https). Only its SHA-256 hash is stored. The short-lived `pc_signin` cookie carries state, nonce and PKCE verifier, signed with `SESSION_SECRET`.
- Disabling a person or removing their roles takes effect on their next request.
- Audit actions: `auth.signIn`, `auth.signInDenied` (with the reason) and `auth.signOut`.

### First administrator (bootstrap)

There are no default passwords and no sign-up page. The first operator admin is granted from the server:

```bash
npm run access:grant -- --email you@company.com --tenant <operator id> --role operator_admin
```

The role is attached to that email address and claimed on first SSO sign-in.

## 8. Authorization

### Implementation (phase 3)

| Area | Route permissions |
|---|---|
| Reads (every `GET`), TMF620 and TMF674 reads | `catalogue.read` |
| `POST /quote` | `quote.run` |
| Catalogues and versions: create, edit, delete drafts | `catalogue.manage` |
| `POST /versions/:id/transition` | `version.approve`, `version.release` or `version.retire`, by target status |
| Offerings and everything on them (charges, services, availability, combination rules, eligibility, categories); TMF620 `ProductOffering` writes | `offering.edit` |
| Prices: `PUT`/`DELETE /offerings/:id/rates` | `price.edit` |
| Special prices: `/rates/:id/overrides`, `/overrides/*` | `specialPrice.manage` |
| Products, charges, network services; TMF620 `ProductSpecification` writes | `productSpec.manage` |
| Markets and currencies | `market.manage` |
| Eligibility templates and rules | `policy.manage` |
| Taxes, GL accounts and their links to charges | `finance.manage` |
| Categories | `category.manage` |
| `GET /api/internal/me` | any caller |

- Internal routes are registered through helpers that require a guard, so a route cannot be added without one. TMF routes are matched against a permission table; an operation missing from the table answers 404 and never reaches its handler.
- A refusal is `403` with the missing permission in `error.details.permission`, e.g. *"You do not have permission to edit prices in this operator"*.
- `tests/integration/permissions.test.ts` checks that:
  - The code's permission list matches the database.
  - Every route declares a permission.
  - A role with no permissions is refused everywhere.
  - Each standard role is allowed exactly where its permissions say, across all internal routes.
- The console reads `/me` on every page and leaves out controls the person cannot use. The server stays the protection.
- Currencies are shared by all operators (ISO 4217 reference data), so `market.manage` in any operator can add or rename a currency for everyone. If that is too broad, it should become a platform-level permission in phase 5.

### Design

- Each route declares its permission, for example `requirePermission('price.edit')`, before the handler runs. Permissions are loaded once per request from the user's or key's roles in the current operator.
- Services re-check where the rule depends on data rather than the route, e.g. four-eyes approval.
- `GET /api/internal/me` returns the user, operator, roles and permissions. The console uses it to hide or disable actions. Hidden is never the only protection.
- The TMF620 and TMF674 endpoints use the same checks: reads need `catalogue.read`, writes need `offering.edit` or `productSpec.manage`.
- Refusals return **403** with the missing permission named, and are logged.

### Four-eyes approval

When a version moves to **Approved**, the server checks the audit log for everyone who changed that version's content: offerings, charges, prices, rules, availability. If the approver is among them, the request is refused with *"You changed this version and cannot approve it"*. Release follows the same rule by default, and an operator may relax it (decision D4).

## 9. Audit log

- Written **in the same transaction** as the change, so a change cannot exist without its record, and a refused change leaves none.
- **Implementation (phase 4, migration 022)** — a deliberate change from "written by the service layer": row triggers (`audit_row_change`) on the 23 catalogue tables write the events, so no code path (console, TMF620, TMF674, scripts, a future service) can skip them. The person comes from per-connection settings (`app.actor_type`, `app.actor_id`, `app.actor_label`, `app.tenant_id`, `app.request_id`) that the API sets on a dedicated connection for each write request (`runAsActor` in `db/pool.ts`). Changes made with no such settings (seeds, migrations, direct SQL) are recorded as `SYSTEM`, "database user <name>". Updates that change only `updated_at` are not recorded. Version status changes are recorded as `version.approve`, `version.release`, `version.retire`. Rolling back 022 removes the triggers and keeps the events.
- Actions are `<entity>.<create|update|delete>`, with entity names in API vocabulary (`offering`, `offeringPrice`, `specialPrice`, `productSpec`, `glAccount` …), never table names.
- **Read API**: `GET /api/internal/audit` (`audit.read`) — filters `versionId`, `offeringId` (the offering, everything attached to it and special prices on its prices), `entityType`, `entityId`, `actor` (part of name or email), `action` (exact, or an entity prefix such as `offering`), `from`, `to`; newest first, `limit` ≤ 200, paged with `before` = the `next` id returned. Each item carries the record and, for updates, the changed fields. `GET /api/internal/versions/:id/contributors` (`catalogue.read`) lists the people who changed a version.
- Contents: time, actor type and id (and a readable label, kept even if the user is later removed), action (e.g. `price.update`), entity type and id, catalogue version, **before** and **after** values as JSON, and the request id.
- **Append-only**: a database trigger rejects UPDATE and DELETE on `audit_event`. Retention or archiving is done by moving whole partitions, never by editing rows.
- Viewable in the console by role holders with `audit.read`, as an "Activity" page and a "History" panel on each offering and version, filterable by person, date and action.
- Sign-ins, refused sign-ins, sign-outs, role grants and revokes, and API key creation and revocation are recorded too. Refused API requests (401/403) are not: they are counted in the metrics (`catalogue_http_requests_total` by status) and logged with the request id.

### Four-eyes (implemented in phase 4)

- A signed-in person who changed a version's content (any audit event on that version other than the lifecycle steps) **cannot approve it**; the server answers 403 *"You changed version v2, so someone else must approve it"* with `details.rule = "fourEyes"`. The check is `changed_version_content(tenant, version, user)` inside the transition transaction.
- **Release** follows the same rule unless `FOUR_EYES_ON_RELEASE=false` (server-wide; a per-operator setting would need a new table and is not in the domain model — flagged as a gap).
- API keys and development mode carry no personal identity, so the rule cannot apply to them; production should use signed-in people for approval.
- The console hides Approve (and Release, when the rule is on) from people who changed the version, and the version page names who changed it.

## 10. Phasing

| Phase | Delivers |
|---|---|
| **1. Model** ✅ done | Migration `021` (with rollback and constraint tests), standard roles for every operator (`ensure_standard_roles()`), `npm run access:grant / access:revoke / access:list` |
| **2. Sign-in** ✅ done | Entra ID (OIDC) login, sessions, operator picker, dev sign-in mode with demo people, sign-out; tested against a simulated Entra ID |
| **3. Enforcement** ✅ done | A permission on every route (internal, TMF620, TMF674), deny-by-default and per-role tests, `/me` with permissions, console hides unavailable actions |
| **4. Audit & four-eyes** ✅ done | Audit triggers on every catalogue table (migration `022`), Activity page and History panels, four-eyes check on approve and release. User guide: [user-guide.md](user-guide.md) |
| **5. Administration** | Managed API keys ✅ done (hashed, one role each, expiry, revoke; `npm run apikey:*`). Still to do: users & roles page, API keys page in the console, custom roles if chosen |
| **Later** | Market-scoped grants (e.g. pricing only for Delhi), SCIM user provisioning from the identity provider, OAuth2 client credentials for machine clients |

Each phase ships with migrations, rollbacks, tests and documentation, as AGENTS.md requires. The application stays usable after every phase: before phase 3, existing behaviour continues.

## 11. Test plan (summary)

- Constraint tests for every new table: tenant isolation, foreign keys, the append-only audit log.
- **Every route has a permission:** a test walks the router and fails on any undeclared route.
- A permission matrix test: each standard role is called against each endpoint and the expected allow/deny result is asserted.
- Four-eyes: editing and then approving as the same user fails; a different user succeeds.
- Sessions: expiry, sign-out, a disabled user, a revoked role, and a tenant header for an operator the user has no role in.
- API keys: only the hash is stored, revoked and expired keys are refused, and the prefix is shown in lists.

## 12. Decisions (approved defaults)

| # | Decision | Recommended default |
|---|---|---|
| **D1** | Are people global (one identity, roles per operator) or separate per operator? | **Global**, with roles per operator (as designed above) |
| **D2** | Standard roles only, or may each operator define custom roles? | **Standard roles in phase 1**, custom roles in phase 5 |
| **D3** | Which SSO provider? | **Microsoft Entra ID, Free tier** (decided 2026-12-16). Entra only proves who the person is (OpenID Connect); roles stay in the catalogue, per operator. Group-to-role assignment and Conditional Access would need Entra ID P1 and are not used. Dev sign-in works without Entra. |
| **D4** | Four-eyes on approve only, or also on release? Switchable per operator? | **Approve and release**, switchable per operator, on by default |
| **D5** | Session timeouts | **30 min idle, 12 h absolute** |
| **D6** | Audit log retention | **7 years**, archived yearly; adjust to your regulator's requirement |
| **D7** | Market-scoped permissions | **Later phase** |
