# User guide: roles, review and change history

For people who use the administration console: product, pricing, finance, approvers, release managers and administrators. It explains who can do what, how a change goes from draft to live, and how to see who changed what.

Technical design: [access-control.md](access-control.md). Operations: [operations.md](operations.md).

## 1. Signing in and choosing an operator

- Open the console at `/admin/`. You sign in with your company account (Microsoft Entra ID). There is no separate password for the catalogue.
- If you work for more than one operator (for example India and Africa), pick one after signing in. You can switch later from the menu at the top right. Everything you see and change belongs to that operator only: the database itself refuses to show or change another operator's data.
- The console only shows the buttons you are allowed to use. If something you need is missing, ask your operator administrator for the right role.
- Development mode (`AUTH_MODE=dev`) replaces sign-in with a list of demo people, each with different roles, so you can try the rules safely.
- **Language.** Use the **EN | हिं** switch at the top right (also on the sign-in page) to show the console and the catalogue viewer in English or Hindi. The page reloads in the chosen language and stays on the same screen; the choice is remembered in this browser. Only the interface changes: catalogue data such as offering, charge and market names stays exactly as it was entered, and the TMF APIs always answer in English.

## 2. Roles

You can hold several roles; you get everything each of them allows.

| Role | Typical person | Can do |
|---|---|---|
| **Viewer** | Sales support, auditors | Read the catalogue, run the price simulator, read the change history |
| **Product manager** | Builds plans and add-ons | Create versions; add and edit offerings with their charges, services, availability, combination and eligibility rules; manage products, charges, network services, eligibility rules and categories |
| **Pricing manager** | Sets prices | Set and remove prices; manage special prices for subscribers, accounts and markets |
| **Approver** | Reviews drafts | Approve a draft version that **someone else** prepared; read the change history |
| **Release manager** | Puts versions live | Release an approved version; retire versions; read the change history |
| **Finance** | Tax and accounting | Manage taxes, GL accounts and their links to charges; read the change history |
| **Operator admin** | Manages access | Markets and currencies, catalogues, who has which role, API keys; read the change history. Deliberately cannot edit offerings or prices, or approve |

Administrators grant roles with `npm run access:grant` (see the README). A page for this in the console is planned.

## 3. How a change goes live

```
 Prepare (Draft)  ──►  Review (Approve)  ──►  Go live (Release)  ──►  Retire
 product / pricing     approver who did       release manager who
 managers              not change it          did not change it
```

1. **Prepare.** A product manager creates a new version, usually a copy of the live one. Product and pricing managers make their changes in the draft. Nothing a customer sees changes yet.
2. **Review.** An approver opens the version, checks it (the History panel shows every change), and clicks **Approve**. The console first checks that the version is complete: every offering has a charge, and every charge has a price in at least one market.
3. **Locked.** From approval on, the version cannot be changed by anyone. To change something, make a new copy and start again.
4. **Go live.** A release manager clicks **Release**. From its start date the version is what CRM and Order Management systems read over the TMF APIs. The previous version stays as it was.
5. **Retire** removes a version from use, or abandons a draft you no longer want.

## 4. The four-eyes rule

**Nobody can approve a version they changed.** Release follows the same rule by default.

- "Changed" means any edit to that version's content recorded in the change history: an offering, a charge on it, a price, a market rule, and so on. Approving, releasing or retiring does not count.
- On a version you changed, the **Approve** button is not shown. Instead you see: *"You changed this version, so someone else must approve it. Changed by …"*.
- Everyone else sees which people changed the version, so the approver knows they are not one of them.
- This holds even for someone with every role: one person can never prepare, approve and release a version alone.
- If a version must be approved urgently and every approver has edited it, a different approver must be given the role. The rule cannot be switched off for approval.
- Your administrator can switch the rule off for **release** only (`FOUR_EYES_ON_RELEASE=false`). For example, a release manager who corrected a price can then still release.
- Systems that connect with an API key have no person behind them, so the rule cannot apply to them. In production, approvals should always be done by people who signed in.

## 5. Seeing who changed what

Everything that changes the catalogue is recorded automatically:
- who made the change (a person, a connected system with its API key, or "System" for setup scripts);
- when it was made;
- what changed, with the old and new values.

Nobody can edit or delete these records. A change that is refused leaves no record.

**Activity page** (menu: *Governance → Activity*): every change in the operator, newest first.
- Filter by **person** (part of a name or e-mail address), **area** (versions and approvals, offerings, prices, special prices, products, charges, markets, eligibility rules, taxes, GL accounts, categories) and **dates**.
- Click **Show older changes** to go further back.

**History panels**: at the bottom of each version page and each offering page.
- The offering history includes its charges, prices, market rules, combination and eligibility rules, categories, and special prices on its prices.
- Each line shows when the change was made, who made it, what was changed and the details. For example: *"offering name: Postpaid 499 → Postpaid 499 (promo)"*, or *"75 INR"* for a new price.

Viewers, approvers, release managers, finance and operator admins can read the history. Product and pricing managers cannot by default; your administrator can grant it.

## 6. Questions

**I can't see a button I expect.**
Your roles don't include it, or the version is no longer a draft. On a version you changed, Approve (and Release, if the rule is on) is hidden on purpose.

**I approved by mistake.**
An approved version cannot be edited. Retire it, copy the live version again and redo the change, or release it if it is correct.

**Why does an old change say "database user postgres"?**
It was made by a setup script or directly in the database, not through the console or the APIs.

**Can the history be exported?**
Not from the console yet. The data is available from `GET /api/internal/audit` for anyone with permission to read the history.
