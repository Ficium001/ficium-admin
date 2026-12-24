# Staff sign-in through Keycloak (ADR 0008 step 3)

Staff sign in to both admin sites through Keycloak realm `ficium-staff`:
password, then a **passkey** (required, no code fallback). Off until configured;
ficium-auth keeps working alongside until the switch.

## How it fits

| Part | What it does |
| --- | --- |
| `worker/index.ts` (each site's Worker) | `/sso/login`, `/sso/callback`, `/sso/refresh`, `/sso/logout`. PKCE S256; refresh token in a sealed `__Host-fa-rt` cookie; refuses a sign-in without `amr` `hwk`. `/sso`, not `/auth`: the Tunnel still sends `/auth/*` to ficium-auth. |
| `src/auth` | `config.js` `auth: "keycloak"` shows one Sign in button; the page keeps only the 5-minute access token. |
| `api/_lib/access.ts` | Accepts a staff token only from realm `ficium-staff`, with this API's audience, from this site's client (`azp`), with a passkey (`hwk`), for a verified `@ficium.net` email. Subject `keycloak:<sub>`. |

## Settings

**Doppler `ficium-admin/uat` → GitHub environment `uat`** (Actions → *Worker secrets (UAT)* → Run workflow, after any change):

| Name | Value |
| --- | --- |
| `ADMIN_APP_KC_CLIENT_SECRET` | Keycloak → ficium-staff → Clients → `ficium-admin-app` → Credentials |
| `ADMIN_PORTAL_KC_CLIENT_SECRET` | same for `ficium-admin-portal` |
| `ADMIN_APP_SESSION_KEY`, `ADMIN_PORTAL_SESSION_KEY` | each: base64 of 32 random bytes (44 characters ending in `=`), different per site |
| `ADMIN_AUTH` | empty (ficium-auth) or `keycloak` |

**Railway, each admin API** (Doppler `admin-app-api/uat`, `admin-portal-api/uat`):

| Name | admin-app-api | admin-portal-api |
| --- | --- | --- |
| `KC_STAFF_ISSUER` | `https://identity-uat.ficium.net/realms/ficium-staff` | same |
| `KC_STAFF_AUDIENCE` | `ficium-admin-app-api` | `ficium-admin-portal-api` |
| `KC_STAFF_CLIENT` | `ficium-admin-app` | `ficium-admin-portal` |
| `KEYCLOAK_INTERNAL_URL` | `http://ficium-identity.railway.internal:8080` | same |
| `KC_STAFF_PROVISIONER_ID` | `ficium-staff-provisioner` | same |
| `KC_STAFF_PROVISIONER_SECRET` | its client secret (Keycloak → Clients → Credentials) | same |

## Staff accounts (Team page)

Once `KC_STAFF_PROVISIONER_ID` / `_SECRET` are set, the Team page manages staff logins in
Keycloak; until then it still uses ficium-auth. The admin DB decides who may do what (four-eyes,
audit); Keycloak only carries it out, through the service client:

| Team page action | In Keycloak |
| --- | --- |
| Invite approved, or re-send | Account created if missing (username = email); email with a 24 h link to confirm the address and register a passkey (+ set a password in password mode). Someone already set up is left alone. A disabled account is refused, not revived. |
| Sign-in reset approved | Sessions end; with "also remove their passkeys" the passkeys are deleted; a new set-up link is emailed. In passkey-only mode a reset always means a new passkey. |
| Suspend / disable | After the admin-DB change: every session ends. If Keycloak is down the status still stands and the page says the sessions could not be ended. |
| Member list | Passkey registered, set-up finished, locked out, last activity (read-only calls). |

Mode unreadable (no `view-realm`): the set-up email asks for a password and a passkey, never less.

## Staff sign-in mode (read-only here)

The Team page shows which mode the staff realm enforces: **passkey only** or
**password, then a passkey**. Both use the same passkey, so switching never asks anyone
to register again. This site cannot change the mode. The only Keycloak right that could
(manage-realm), held next to manage-users, would let a compromised API weaken staff
sign-in. Switching is a reviewed change in ficium-identity (realm file, then bind the
flow on the live realm; `docs/CUTOVER.md` there). The provisioner client needs
`view-realm` (granted and in its scope) for the panel. Without it the panel says so.

## Switch order

1. API settings above (both APIs then accept Keycloak and ficium-auth tokens).
2. Worker secrets in Doppler; deploy (sign-in mode still ficium-auth).
3. Each staff member: Keycloak staff account (verified email), two passkeys; their admin-DB login re-linked to `keycloak:<sub>` by a reviewed migration.
4. `ADMIN_AUTH=keycloak`; deploy. Undo = clear it and redeploy.
