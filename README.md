# ficium-admin

Ficium's internal staff app. Not customer-facing. Modules:

- **KYC checks** — turn a verification check on (immediate) or ask to turn it off (a second admin must
  approve; never your own request), with a required reason and a full change history.
- **Offers** — what Ficium posts on the borrower app's Offers tab, by category, for a number of days. Never a
  bank's advert. A second admin approves each one. See *Offers* below.
- **App releases** — which versions of the iPhone and Android apps may still run. Per platform: the
  latest version in the store, the minimum version allowed (anything older must update before it can be
  used) and the store link. Every change is four-eyes: one admin asks with a reason, a different admin
  approves. The admin DB refuses a minimum above the latest released version. The page also shows how
  many borrowers used each app version in the last 7 and 30 days (totals read from the borrower app's
  signed API), and how many a new minimum would block, before it is asked for. See *App releases* below.
- **Team** — the same standard as the bank portal's user module, on both sites. Three tabs:
  - *Members*: search, username, groups, sign-in state (password set, authenticator on, locked), last
    sign-in and last use of this site. Invite, change groups, rename, **reset sign-in** (optionally also the
    authenticator, for a lost phone), reactivate: each is **asked for by one admin (`iam.manage`) and
    approved by a different one (`iam.approve`)**, never about yourself; the approval is the change.
    Suspend and disable are immediate and one-person: cutting access off never waits. The last active
    super admin can't be removed. Requests expire after 7 days.
  - *Groups*: the permission sets people are given. Built-in groups can have their permissions changed
    (Super admin is locked); new groups can be created and, once empty, retired. All four-eyes.
  - *Approvals*: what's waiting (with a now / after-approval table), and what was decided.

  Staff accounts live in Keycloak's `ficium-staff` realm, reached through the service client
  `ficium-staff-provisioner` (manage users only; it cannot change how staff sign in). Approving an invite
  creates the account and emails the person a set-up link, inside the same admin-DB transaction; if Keycloak
  refuses or is unreachable, the transaction rolls back and the request stays pending. Someone who already
  has a staff account keeps it. An approved sign-in reset ends every session and, with *reset passkeys*,
  removes them (lost or replaced device); suspend and disable also end every session at once. Passkey
  status, set-up state, lockout and last activity are read live from Keycloak, never copied here. The
  sign-in mode (passkey only) is shown read-only: changing it is a reviewed change to the realm in
  `ficium-identity`. Database: `app_admin/0017` and `portal_admin/0014` (`team_four_eyes`, one template:
  `db/admin-db/platform/team_four_eyes.sql.tmpl`, regenerate with `node scripts/gen-team-migration.mjs`);
  tests `db/admin-db/tests/team_four_eyes.sql` (`-v db=app_admin` or `portal_admin`), `api/_tests/team.test.ts`.

- **Commission** (portal admin) — what Ficium charges a bank on each booked deal, per bank, product,
  both, or the platform default. Each rule is a fee model (portal-api db/072, shared logic in
  `api/_lib/fee-model.ts`): a percentage of the booked amount (loans), of the first year's money in (first
  amount + monthly amount x months, for regular savings/investment plans), or per year of term (deposits,
  bonds), banded rates (marginal or whole), or a fixed fee; with an optional minimum and maximum fee and a
  clawback window (full or pro rata) that credits the fee back when the bank reports the account closed
  early. "Try it on an example deal" asks the Portal DB to work the fee out with the same function the
  booking uses. Ask to set a rule from a date (never backwards) or to end an override; a second admin
  approves and portal-api applies it to `billing.commission_rule` (Portal DB). Rules are never edited, so
  what was charged when stays on record. Statements show clawback credits in the month the account closed,
  and the net. Banks without the deals module are never charged.

## How it's protected

```
browser ──/sso/* (this site's Worker)──► Keycloak realm ficium-staff: passkey only → RS256 access token
        ──/api/* + Bearer token ─► Cloudflare Access ─► Tunnel ─► admin API (Railway, private)
                                    verify token (realm keys) ──► Admin DB (Neon)  api.begin_session(sub, email, …)
```

- **Identity is Keycloak** (`ficium-identity`, realm `ficium-staff`, ADR 0008; ficium-auth retired
  11 Dec 2026). Staff sign in with a **passkey only**, no password. The API accepts a token only if it
  is RS256-signed by the realm (`KC_STAFF_ISSUER`, keys fetched over the private network when
  `KEYCLOAK_INTERNAL_URL` is set), carries this API's audience (`KC_STAFF_AUDIENCE`), comes from this
  site's own client (`azp` = `KC_STAFF_CLIENT`), shows a passkey sign-in (`amr` contains `hwk`) and has
  a verified staff email. Cloudflare Access (`CF_ACCESS_*`) remains a configuration-only alternative.
- **Two gates before the code runs.** Cloudflare Access covers the whole admin host (email PIN), and
  then the API checks the Keycloak token. The APIs have no public address: only the Tunnel reaches them.
- **Then the admin DB decides**: the person must be an invited, active admin there, with the permission for
  the action. Bank users can never get in: different realm, not invited.
- **The refresh token never reaches page JavaScript.** The Worker (`worker/index.ts`) runs the sign-in
  (PKCE S256, state, nonce) and keeps the refresh token in an `HttpOnly; Secure; SameSite=Strict`,
  `__Host-` cookie, sealed with AES-256-GCM (`SESSION_KEY`). The access token is kept in memory only.
  Each site (app, portal) has its own Keycloak client and its own `SESSION_KEY`. Everything is
  same-origin, so the CSP stays `connect-src 'self'` and no CORS is needed.
- **Fail closed.** No identity provider configured → 503. No or invalid token → 401.
- **No service key.** CI fails if one appears. The backend's DB role has no table access at all: every
  request is one transaction that starts with `api.begin_session(sub, email, …)`, and the admin DB decides
  who the admin is (invited by email, bound to the token subject on first sign-in) and what they may do.
- **Every change is audited** in the admin DB's append-only, hash-chained `audit.event` (who, before →
  after, reason, request id, IP). KYC changes are also mirrored into the App DB's
  `admin.kyc_settings_change` when they are applied there.

## Two sites, one codebase

The same repo deploys as **two separate sites**, each a Cloudflare Worker with its own Railway API
(`admin-app-api`, `admin-portal-api`). Nothing is shared at runtime: each has its own admin database,
its own credentials, its own Keycloak client and its own URL.

| | App admin | Portal admin |
|---|---|---|
| `ADMIN_SITE` / `VITE_ADMIN_SITE` | `app` (default) | `portal` |
| Modules | Borrowers, KYC checks, KYC reviews, Offers, App releases, Services, API traffic, Audit, Team | Applications, Banks, Roles, Compliance, Commission, Services, API traffic, Audit, Team |
| Admin DB (`ADMIN_DB_API_URL`) | Neon `app_admin` | Neon `portal_admin` |
| Reaches the product | app `/api/internal?op=admin-sync` over HTTPS (signed) | portal-api `/internal/admin/v1` over HTTPS only |

An endpoint that belongs to the other site answers 404, so a misrouted call cannot touch the
wrong product.

**Rule: services talk through APIs, never through each other's databases.** The portal admin site
has no Portal DB credentials at all. It reads and changes bank data only through portal-api's
`/internal/admin/v1` endpoints. Every call is HMAC-signed with `ADMIN_PORTAL_SIGNING_KEY` (same
`Ficium-Signature` scheme as the integration contract) **and** carries the signed-in staff
member's own Keycloak staff token (passkey), which portal-api re-verifies. Neither a
leaked key nor a stolen token is enough alone.

Compliance flow: document reviews are decided by one reviewer. Waivers are four-eyes: one admin
asks, a different admin approves, enforced in the admin DB and again by portal-api. For a change,
the admin-DB transaction stays open across the portal call; if the portal refuses or is
unreachable, it rolls back and nothing is recorded as done anywhere. Commands are idempotent by
`command_id`, so a retry never applies twice.

### Products and their info pages

App site, **Products**. The catalogue the borrower app reads: every product, its limits, questions, info page and whether
it has a tile on Home. Saved changes reach the app within a minute. Switching a product on or widening its limits takes a
second admin; the rest applies at once.

A client reads the info page before the first question and before the ID check: what the product is, who can ask, the main
rules, the papers to have ready and what to know first. **No rates and no returns**: only a bank's offer has one. A product
can't be offered without its page (admin DB, `0028_product_info`). **Currencies** are the ones in the list next to the amount in the app (admin DB, `0029_product_currencies`). The limits stay in
rupees. The app's database converts at the day's rate and refuses what is outside them; so does each bank's.
For a loan, *Which one a client can choose* starts on the currency of their salary only (`0030_loan_currencies`): the loan,
the offers and the repayments are all in it. Adding a currency to a product on offer, or loosening that, takes a second admin.
*Most of the pay that loans may take* decides which offers the app marks *Fits your pay*: see *Offers*.

*Last checked on* is the day somebody last compared the
rules with their source, and clients see both. Where the rules come from:

| Rule | Source |
|---|---|
| Home loans: repayments up to half of gross pay | [Guideline on debt-to-income, 17 Jun 2021](https://www.bom.mu/sites/default/files/guideline_on_computation_of_debt-to-income_ratio_for_residential_property_loans_17_06_2021_0.pdf) |
| Home loans: up to 100% of the value, 80% if self-employed or on contract | [Additional macroprudential measures, 29 Jun 2022](https://www.bom.mu/sites/default/files/additional_macroprudential_measures_for_the_banking_sector_29.06.2022.pdf) |
| Banks must check the MCIB before they lend | [About the MCIB](https://bom.mu/sites/default/files/about_the_mcib_6.pdf) |
| Deposits insured up to Rs 300,000 a person, a bank, for residents | [Deposit Insurance Scheme](https://www.bom.mu/mauritius-deposit-insurance-scheme) |
| Shares: a CDS account through a licensed stockbroker | [Stock Exchange of Mauritius](https://stockexchangeofmauritius.com/education-investor-services/investor-education/trade-on-sem-in-2-steps) |
| Papers to have ready | The standard deal stages: `ficium-portal-api`, `db/reference/reference.sql` |
| Home loan example rate, 6.15 | [Bulletin, July 2026](https://www.bom.mu/sites/default/files/pdf/Research_and_Publications/Monthly_Statistical_Bulletin/msb_july_2026.pdf), table 17c: 5.88 in June, plus the [Key Rate rise](https://www.bom.mu/media/media-releases/key-rate-raised-25-basis-points-500-cent-annum) of 0.25 in November |

The other lines are general practice, worded with "usually" where banks differ. The app has the same catalogue built in, for
when it can't read this one (`ficium`, `requests/catalog/defaults.ts`).

### Countries of the borrower app

*App > Countries* holds the rules a borrower meets in each country: time zone, mobile numbers, the name of the identity card and an
ordinary monthly salary (scores compare incomes with it). *Add a country* starts it closed, with a copy of another country's products,
all off. While it is being set up, changes apply at once. Opening it, pausing it, or changing one that has been open needs a second
admin, and it can't open while a rule or a product on offer is missing. Its currency never changes.

*Products* shows one country at a time. The country is the last part of the address (`#products/edit/leasing/KE`); none is Mauritius.

- Database: `app_admin/0038_countries.sql` (row security keeps each catalogue apart); tests `db/admin-db/tests/countries.sql`,
  `api/_tests/markets.test.ts`, `src/markets/markets.test.tsx`. Served as `/api/kyc?module=markets`.
- The App DB needs `20270107090000_home_currency` first. Topics: `market.changed`, and `catalog.published` with a `country`.

### Common questions

App site, **Common questions**. Ready answers clients read next to Fixie, in the borrower app; they use none of a client's
messages. Saving changes the draft only: clients keep reading the approved text until a second admin, who neither asked for it
nor wrote it, approves the new one. Hiding one, or changing the order, applies at once (admin DB, `0033_faqs`; topic `faq.published`).
Leave out rates and rules that change. *Then asked Fixie* counts clients who read an answer and still asked: a high number
means the answer isn't clear enough. Counts are totals; nobody is named.

### Complaints and cases

App site, under **Customers**. Every complaint, problem, question or piece of feedback from a borrower is a
case (CASE-0001) with an owner, an acknowledgement deadline and an answer deadline, and an append-only
timeline. Complaints also record whether they were upheld (fully, partly, not), the redress, and whether
they were referred to a regulator or ombudsman; the page shows the complaints register for the last 12
months (answered on time, upheld rate, by subject).

- Deadlines come from **Ficium's own targets** per kind (seeded: complaints acknowledged in 48 h, answered in
  15 days), editable on the page with a reason. They are copied onto each case when it opens, so a change
  never moves an existing deadline. Not a regulation: if Ficium is licensed, set them to the regulator's rules.
- `case.view` / `case.manage` (super admin, compliance, operations; not read-only: cases hold names and
  what people said). Deciding a complaint needs `case.resolve_complaint` (super admin, compliance); upheld
  needs the redress. A case can be reopened within 30 days. Every step is audited.
- Database: `app_admin/0016_support_cases.sql`; tests `db/admin-db/tests/support_cases.sql`,
  `api/_tests/support-cases.test.ts`. Served as `/api/clients?module=cases`.

### Data protection

App site, under **Customers**. Requests from people about their personal data under the Data Protection
Act 2017 (a copy, correction, erasure, restriction, objection, an automated decision, withdrawn consent),
and the retention schedule.

- Each request gets a reference (DP-0001), a deadline **one month from receipt** for every kind (the Data
  Protection Office's guidance for access; the others are "without undue delay"), an owner and an
  append-only timeline. The database refuses to start work, or complete it, before the requester's identity
  check is recorded.
- `dp.view` / `dp.manage` (super admin, compliance, operations; not read-only: requests hold names and
  contacts). Completing or refusing needs `dp.close` (super admin, compliance). Every step is audited.
- The retention schedule is seeded with what the borrower app enforces today (error reports and traffic
  counts 35 days; non-regulated data deleted at closure; regulated records at least 7 years) and marks
  what nobody has decided (vault documents, admin audit logs, these requests) as **Not decided**.
- Database: `app_admin/0014_data_protection.sql`; tests `db/admin-db/tests/data_protection.sql`,
  `api/_tests/data-protection.test.ts`. Served as `/api/clients?module=dp`.

### Incidents

Both sites, under **Monitoring**. Outages, security events, failed changes and supplier failures: severity
(1 service down or data exposed, 2 a major feature broken for many, 3 minor), when it started and when it
was noticed, an owner, an append-only timeline, the root cause and follow-ups. Any failing row on Services
has a **Report an incident** link that opens the form for that service.

- **Personal data.** The Data Protection Act 2017 s.25 requires telling the Data Protection Commissioner
  without undue delay and, where feasible, within 72 hours of becoming aware (s.26: the people affected,
  when the risk to them is high). Once an incident is marked as involving personal data, the countdown
  shows on the page and as a red alert on the Audit health banner (and in the hourly dispatcher's log on
  the app site) until the report is recorded, or compliance records why it is unlikely to put anyone at risk.
- Open severity 1 and 2 incidents are also alerts on the Audit banner.
- `incident.view` (all roles) / `incident.manage` (super admin, compliance, operations) / `incident.close`
  (super admin, compliance; also the only role that may decide a breach is not reportable). Closing needs
  it resolved, a root cause, every follow-up done and the breach question answered. Every step is audited.
- Database: `app_admin/0015_incidents.sql`, `portal_admin/0013_incidents.sql`; tests
  `db/admin-db/tests/incidents.sql` (`-v db=app_admin` or `portal_admin`), `api/_tests/incidents.test.ts`.
  Served as `/api/audit?module=incidents`.
### Marketplace

App site, under **Product**. Is the marketplace working: requests posted, how many got a bid and how fast
(median and 90th percentile), how many were accepted, how many the bank then declined, per product and per
week, for the last 7 / 30 / 90 days or 12 months. At the top, the liquidity alarm: open requests with no bid
after 24 hours, and how long the oldest has waited.

- The borrower app counts (`admin_marketplace_stats(days)` in its database, service_role only) and returns
  totals only over the signed admin channel (`op=admin-app`, action `marketplace`). No borrower, request or
  bank is named, and this site keeps only the fields it shows (`cleanMarketplace`).
- Served as `/api/kyc?module=marketplace` (`api/_lib/marketplace.ts`). Gated by `traffic.view`, the
  monitoring permission Services and API traffic use, checked in the admin DB first. No admin DB migration.
- When the borrower app cannot answer, the page says which cause it is (keys do not match, channel off, the
  borrower app not yet deployed with this read, its database change not applied).

### Services

Both sites. Every service the site depends on, whether it is answering right now, and a **Test** button
per service (`api/_lib/services.ts`, served as `/api/audit?module=services`: the site is at the 12-function cap).

| App site | Portal site | Test |
|---|---|---|
| This admin API | This admin API | answering the request |
| Admin DB (`app_admin`) | Admin DB (`portal_admin`) | `select 1`, timed |
| Sign-in service (Keycloak) | Sign-in service (Keycloak) | the `ficium-staff` realm's public keys, present |
| Borrower app | Portal API | `GET /api/keepalive` (also App DB and missing migrations) / `GET /health` |
| Channel to the borrower app | Channel to the portal | the existing signed read (`op=admin-app` stats / query `traffic.overview`) |
| Delivery of changes | — | outbox backlog and dead letters (`api.ops_health_view`, needs `audit.read`) |
| Keys and tokens | Keys and tokens | none past its date or due within 14 days (`api.credential_alerts()`) |
| Latest deploys (3) | Latest deploys (4) | GitHub commit status of `main` (see below) |

- **No address ever comes from the browser.** The page sends a service key; the server looks the test up
  in a fixed registry and refuses any key the site does not list. This is what stops the button from being
  a request-forging tool against anything the deployment can reach.
- **Every test only reads.** No endpoint that writes is in the registry, which is why a test can be run at
  any time. That is also why this is a list of services, not of every endpoint: testing a write endpoint
  (accepting a bid, say) would perform it.
- Gated by `traffic.view` (all roles), checked in the admin DB before anything is probed. No migration.
- The same service is not tested twice within 3 seconds (per instance, best effort).
- The portal API's `/health` does not touch its database; the channel test does. Each row says what its test
  proves and what it does not.

### Keys and tokens

Both sites, under **Setup**. A register of every key and token the site depends on (the app site: itself,
the borrower app and the mobile release pipeline; the portal site: itself, the portal API and the bank
portal; both: the sign-in service and the deploy status token). Each entry says what it is for, where it
is kept, who owns it, and when it must be replaced: its expiry date, or the last rotation plus the
rotation period, whichever is first. Served as `/api/audit?module=credentials` (`api/_lib/credentials.ts`).

- **Names, places and dates only.** The values stay in Doppler, Railway or GitHub secrets. Anything that
  looks like a secret value (known key prefixes, a private key, a JWT, a connection string with a password,
  a 40+ character key-like run) is refused by the API and again by the database, and request bodies are
  never logged.
- 14 days before a date: amber on Services ("Keys and tokens" row) and on the Audit health banner. After
  it: red, and on the app site the hourly dispatcher logs `ALERT ops health`. Due-soon entries are logged
  as `ALERT due soon`.
- Entries with no date at all show "No date recorded" and keep the Services row amber: no warning can be
  given for a key nobody dated.
- `credential.view` (all roles) / `credential.manage` (super admin, operations). One admin is enough, with
  a reason; every change is audited. An entry describes a system, it does not change one.
- Database: `app_admin/0013_credentials.sql`, `portal_admin/0012_credentials.sql`, seeded with every key
  the code reads. Tests: `db/admin-db/tests/credentials.sql` (run with `-v db=app_admin` or `portal_admin`),
  `api/_tests/credentials.test.ts`.

### Latest deploys

Services also shows, per project, whether the newest commit on `main` reached this environment:

- **Websites** (Cloudflare Workers) deploy from GitHub Actions: the check run `deploy-<env>`.
- **APIs** (Railway) post a commit status `<Railway project> - <service>`. Only this environment's own
  project counts (`RAILWAY_PROJECT_NAME`, set by Railway), so a UAT deploy is never read as production's.

`<env>` is `DEPLOY_ENV`, else Doppler's `DOPPLER_ENVIRONMENT`, else `uat`. A failed deploy is "Failed" with a
link to the log (only ever a github.com or railway.com link); the last good deploy keeps serving.

| App site | Portal site |
|---|---|
| Borrower app website (`ficium`, Workers) | Bank portal website (`ficium-portal`, Workers) |
| Borrower API (`ficium`, Railway `ficium-api`) | Portal API (`ficium-portal-api`, Railway) |
| This admin site (`ficium-admin`, Workers) | This admin site (`ficium-admin`, Workers) |
| This admin site's API (Railway `admin-app-api`) | This admin site's API (Railway `admin-portal-api`) |
| Sign-in service (`ficium-identity`, Railway) | Sign-in service (`ficium-identity`, Railway) |

Needs `GITHUB_STATUS_TOKEN` in both admin API configs: a **fine-grained** token, owner Ficium001, only the
repositories above, permissions **Commit statuses: read** and **Checks: read**, nothing else. Record its
expiry under Keys and tokens. Without it the rows say "Not set up"; when it expires they say so, not "Failed".

### Database changes merged but not applied

Each admin database lists the migrations it has applied (`meta.schema_migration`, read through
`api.schema_status()`). Each deployment carries the list it was built with
(`api/_lib/expected-migrations.ts`, generated by `node scripts/expected-migrations.mjs`; CI fails if it
is out of date). A migration in the repo that the database has not applied, or one edited after being
applied, is raised in three places:

- **Services** page: the "Database changes" row is Broken and names the migrations.
- **Audit** page health banner: "Needs attention", with the same line.
- The hourly dispatcher (app site) logs it as `ALERT ops health`.

After merging a PR that adds a migration, run `db/admin-db/migrate.sh <db>`; these clear on the next load.
A database ahead of the deployment (migration applied before the code deployed) is not reported.

### App releases

```
admin asks ─► release.change_request ─► a different admin approves ─► release.policy (version + 1)
                                                                        └─► outbox: app.release_policy_changed
borrower app: /api/internal?op=admin-sync ─► public.app_release_policy ─► read by every installed app
borrower app: /api/internal?op=admin-app  ◄─ this page reads totals per app version (signed, no personal data)
```

- Migration: `db/admin-db/app_admin/0010_app_release.sql`, applied to `app_admin` on 2026-11-16 (recorded
  in `meta.schema_migration`, so `migrate.sh app_admin` reports it as up to date). The borrower app's
  matching migration (`20261116120000_app_release_policy.sql`) was applied to the App DB the same day.
- Permissions: `release.view` (all roles), `release.request` (super admin, operations),
  `release.approve` (super admin, compliance). Never your own request.
- The API is served as `/api/kyc?module=releases` (grouped when the old host allowed 12 function files).
  The handler is `api/_lib/releases.ts`.
- "In force in the apps" on the page means the borrower app has applied the same policy version as the
  admin DB. "Not yet delivered" means the outbox is still retrying (hourly, alert after dead-letter).
- The page also lists the errors the phone apps reported in the last 7 days, per app version, most
  widespread first (read with the usage totals; scrubbed of personal-looking data by the app and by
  its database). Crashes in the native shell itself appear in the store consoles, not here.
- `db/admin-db/tests/app_release.sql` exercises the whole workflow against a scratch database.

### API traffic

One page on both sites ("API traffic") that shows every API channel the product uses, in and out, and can
pause one. Per channel: calls, failures (5xx and no answer), refused (4xx, the caller's mistake), median and
slow (p95) time, last success, last error, and a 24-hour strip. Shown as the product reports it, so each site
sees only its own product.

```
app site:    page ─► api.traffic_* (admin DB, audited) ─► outbox: api.channel_policy_changed ─► /api/internal?op=admin-sync
             page ◄─ /api/internal?op=admin-app {"action":"traffic"} (signed, totals only)
portal site: page ─► api.traffic_* (admin DB, audited) ─► portal-api /internal/admin/v1/commands (api_channel.pause|resume)
             page ◄─ portal-api /internal/admin/v1/query (traffic.overview)
```

- Migrations: `db/admin-db/app_admin/0011_api_traffic.sql` and `db/admin-db/portal_admin/0010_api_traffic.sql`.
  Product side: `ficium` `20261117090000_api_traffic.sql` and `ficium-portal-api` `db/064_api_traffic.sql`.
  Apply the product migrations first, then these, then deploy the products, then this site.
- Pause is immediate, one person (`traffic.control`: super admin, operations). Resume is four-eyes
  (`traffic.control` asks, a different person with `traffic.approve` approves; 72 h to act). Seeing the page is
  `traffic.view`. Every change is in the hash-chained audit log with its reason.
- The admin channel itself (and, on the portal, bank staff using the portal) can be monitored but never paused;
  the databases on both sides refuse it, so a bug in the page cannot lock everyone out.
- What a pause does: inbound channels answer `503 channel_paused` with `Retry-After` before doing any work;
  outbound event channels stop claiming from the outbox, and a sender that meets a paused receiver holds the
  event without using a retry attempt, so a long pause cannot dead-letter anything. Bid acceptance and document
  sending refuse with "try again shortly" before anything is prepared. Bank webhooks are recorded as held and
  never count toward auto-disabling an endpoint. While the AI steps of KYC are paused they behave exactly as
  when the provider is down (the AI review is skipped; ID reading falls back to typing it in).
- A version number per channel makes a replay or a late delivery harmless: a product applies only a newer one.
  If the product is unreachable the page says so and still shows the admin side's state.
- The API is served by `api/audit.ts` as `?module=traffic` (12-function limit). Handler: `api/_lib/api-traffic.ts`.
  Env: the app site reuses `APP_ADMIN_SYNC_URL` and `APP_ADMIN_SYNC_SIGNING_KEY`; the portal site reuses the
  portal-api settings above. Nothing new to configure.
- Counts are monitoring-grade: servers batch in memory and write at most every ~10 s each, so the last seconds
  of a busy server can be missing after it is recycled. Not an audit record; the audit log is.
- Tests: `db/admin-db/tests/api_traffic.sql`, `api_traffic_portal.sql`, `api/_tests/api-traffic.test.ts`.

### App site sync over HTTPS

The outbox worker delivers to the borrower app's API. Both of these must be set on the **app
admin** project; without them every event fails and backs off, and the health check raises an alert:

| Name | Value |
|---|---|
| `APP_ADMIN_SYNC_URL` | `http://ficium-api.railway.internal:8080/api/internal` (private network; https elsewhere; each call sets its own `?op=`; a wrong host, path or scheme shows as down on Services and alerts hourly) |
| `APP_ADMIN_SYNC_SIGNING_KEY` | new random key; the same value goes in Doppler `ficium-app` as `ADMIN_SYNC_VERIFY_KEYS` |

The old direct App DB connection (`APP_DB_SYNC_URL`, `APP_DB_CA_CERT`, role `ficium_admin_sync`) was
removed on 2026-11-24: no service holds credentials to another service's database.

## The interface

- **`src/nav.ts` is the map.** Modules, pages, each page's tabs, its one-line purpose and its search words live there; the
  menu, Ctrl K, the page headers and Home all read it. A new page = an entry there plus its component in `PAGES` (`src/App.tsx`);
  the tests fail if either is missing.
- **Every list is `src/ui/List.tsx`**: search, filters, sortable columns, pages, and rows that open in place (`expand`) or lead
  to their own page (`href`). Never build a table by hand for records.
- **Everything four-eyes is decided in Approvals** (`src/approvals/sources.tsx`). A page shows "Change waiting" and links there;
  it has no approve button of its own. Decided requests are in each page's History tab.
- Addresses are `#page/tab` or `#page/<id>/tab`; the old `#page` addresses still work.

## Deploy

Both sites run on **Cloudflare Workers** (static frontend, `wrangler.jsonc`) with their APIs on
**Railway** (`admin-app-api`, `admin-portal-api`, Singapore, private network only), reached through
the Cloudflare Tunnel; `/api/*` stays same-origin. Merging to `main` deploys both. Every variable comes
from Doppler `ficium-admin` (`uat_app`, `uat_portal`; production gets `prd_app`, `prd_portal`), never set
in Railway or Cloudflare directly. Hosts, Access and the Tunnel are in `ficium-infra` (Terraform).
Details: [docs/CLOUDFLARE_RAILWAY.md](docs/CLOUDFLARE_RAILWAY.md).

## Offers

App site, under **Marketplace**. An offer opens a product of the catalogue. It names no bank and gives no rate: the client asks,
and every bank with that product can reply (admin DB, `0036_offer_posts`; topic `offers.published`).

```
draft ──ask──► waiting ──a second admin approves──► on show, 1 to 90 days ──► ended ──ask again──► waiting
                  │                                        │
                  └──rejected, with a reason──► draft      └──taken off, with a reason──► ended
```

- **What it has:** a category, a product, a title, a text, how many days it is shown and, if you like, a first day, photos (as many as you like, clients swipe) and a video.
  The days start with the approval, or on that first day. Nothing has to be done at the end: the app knows when each one stops.
- **Four-eyes:** the second admin neither asked for it nor last edited it. Saving changes the draft only: clients keep the approved
  one until the new one is approved, and its days go on from where they started. Taking one off needs a reason and no second admin.
- **Refused:** a "%" in the title or the text, a product that is switched off, a loan's example outside the product's limits. That it
  names no bank and promises nothing, also in the picture, is for the second admin to check.
- **Categories** have their own tab. They only sort what is there, so a new name or order applies without a second admin.
- **Fits my pay:** a loan has an example, an amount and a number of months. The app works out the monthly cost at the product's
  *example rate*, adds what the client repays now, and marks the offer *Fits your pay* while that stays within the product's
  *Most of the pay that loans may take* (Products; `0035_pay_share`). A client can filter by it. Nothing is hidden otherwise, and nobody
  is refused. It is worked out on the client's phone and kept nowhere, and the tab never writes out what the client earns. Home loans start at 50%, the Bank of Mauritius's limit; other
  loans to a person at 40%, Ficium's own choice; business loans have none. Raising it takes a second admin.
- **Reporting** has its own tab: views, phones reached, opened, saved, shared, video played and watched to the end, requests, and what
  came of them up to deals done. For 7, 30 or 90 days or 12 months, by day or week, by offer, category and format, and as a CSV file. Each offer opens its own page.
  The app counts, in totals: no client, request or bank is named, and banks are not told where a request came from. A view is half of
  the offer on the screen for a second, once in 30 minutes. *Phones reached* is the first view on a phone or browser, kept on it.
- Up to 100 offers go out, those that ended in the last 30 days included: the app takes a document of up to 256 KB.
- **Pictures and videos** go to the R2 bucket `ficium-media-<env>`, served at `media<suffix>.ficium.net` (path `offers/<uuid>.<ext>`,
  unguessable, create-only so an approved one can't be swapped). The API (`/api/offer-media`) writes with an R2 token for that one bucket
  (Doppler: `R2_*`, `MEDIA_PUBLIC_URL`). JPEG, PNG or WebP up to 2 MB, or MP4 with H.264 up to 20 MB and 60 seconds, checked against
  the declared type. The app shows them from that host only. A video has a picture until it plays: a still is made if none is given. It
  plays without sound while it is on the screen, and not by itself for a client whose phone asks for less movement or data.
  Missing or partial R2 settings fail closed.

Banks' adverts ended with `0036`. `offers.offer` keeps them as a record, and `public.offer_listing` in the App DB stays for older apps, empty.

## Admin database (Neon)

Since 2026-10-25 the pages use the admin DB (`app_admin` on Neon project `Ficium_admin`), not the App DB
`admin` schema. Migrations, roles and design: [`db/admin-db/README.md`](db/admin-db/README.md). No real
customer data goes into Neon before the paid-plan / PITR / IP-allowlist gate in that README.

### Publish path (admin DB → App DB)

```
Neon app_admin                         App DB pg_cron (hourly sweep)           App DB
api.* writes change + audit + outbox ─► /api/outbox-dispatch ─► admin.sync_apply ─► offer_listing /
                                        claim (lease) → apply → ack/nack            kyc_settings /
                                                                                     platform_config
```

- **Trigger:** App DB `pg_cron` job `admin-outbox-sweep` (hourly, `admin.trigger_outbox_dispatch()`, migration
  `admin_outbox_trigger_v1`, Access token added in `20261201180000_admin_outbox_cf_access`) calls the
  endpoint. Hourly because each call wakes the Neon DB (free tier scales to zero); after the cut-over the
  admin API dispatches right after each write, so the sweep only handles retries.
- `/api/outbox-dispatch` is behind its own Cloudflare Access app, opened only by the scheduler's service
  token (`ficium-infra` `machine_access.tf`); the API also requires `Authorization: Bearer $CRON_SECRET`
  and fails closed (503) without a 32+ character secret.
- One database credential, `app_admin_worker` (Neon, outbox functions only), plus the HMAC key that signs
  each delivery to the app's API (`APP_ADMIN_SYNC_SIGNING_KEY`). See `.env.example`.
- Safe under retries, overlap and reordering: leases + `SKIP LOCKED` on the Neon side, per-aggregate
  version + event-id dedupe on the App DB side. Failures back off exponentially and dead-letter after
  12 attempts (`outbox.event.failed_at`).

Enable it in a new environment: (1) Doppler `ficium-admin/<env>_app`: `ADMIN_DB_WORKER_URL`,
`APP_ADMIN_SYNC_URL`, `APP_ADMIN_SYNC_SIGNING_KEY`, `CRON_SECRET` (the sync redeploys). (2) App DB SQL editor,
same secret value and the Access token from `terraform output machine_tokens`:
`select vault.create_secret('<CRON_SECRET>', 'admin_outbox_cron_secret');` (and
`admin_outbox_cf_access_id` / `_secret`, `admin_outbox_dispatch_url`), then clear the editor history.
Until (1) the endpoint answers 503; until (2) the sweep does nothing.

## Develop

```
npm ci
cp .env.example .env.local   # set ALLOW_DEV_AUTH=1 and DEV_ACTOR; refused on any hosted deployment
npm run build:api && node --env-file=.env.local dist-server/index.js   # API on :8080
npm run dev                  # site on Vite; sign-in (/sso/*) needs `npx wrangler dev`, see vite.config.ts
```

Check names and descriptions live in `api/_lib/checks.ts`. The keys must match `kyc.check_setting` in the
admin DB and `public.kyc_settings` / `admin._sync_kyc` in the App DB; the databases are the final authority.
