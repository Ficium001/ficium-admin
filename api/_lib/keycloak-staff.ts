/**
 * The Keycloak staff realm (ADR 0008), through the service client `ficium-staff-provisioner`
 * (client credentials; realm-management manage-users, view-users, view-realm): the staff
 * sign-in mode (read-only) and staff accounts (below). This API cannot change the mode: switching modes is a
 * reviewed change to the realm (ficium-identity, decided 11 Dec 2026), because the only
 * Keycloak right that could would also let a compromised API weaken staff sign-in.
 *
 *   KC_STAFF_ISSUER                 https://<keycloak>/realms/ficium-staff
 *   KEYCLOAK_INTERNAL_URL           (optional) private address, e.g. http://ficium-identity.railway.internal:8080
 *   KC_STAFF_PROVISIONER_ID/_SECRET the service client
 */
import { isAllowedServiceUrl } from "./service-url.js";
import { StaffLoginError, type ProvisionResult, type ResetResult, type StaffAccount } from "./staff-login.js";

type Env = Record<string, string | undefined>;
export type SignInMode = "passkey_only" | "password_and_passkey" | "unknown";
export type SignInPolicy = {
  mode: SignInMode;
  flow: string;                 // Keycloak's flow alias, shown for support
  passkey_user_verification: string | null;  // "required": biometric or PIN on every sign-in
  passkey_discoverable: boolean;
  session_hours: number | null; // how long a sign-in counts before asking again
};

export class KeycloakStaffError extends Error {
  constructor(public status: 502 | 503, message: string) { super(message); }
}

const FLOWS: Record<string, SignInMode> = { "staff passkey": "passkey_only", "staff browser": "password_and_passkey" };

function realmBase(env: Env): { base: string; realm: string } {
  const issuer = env.KC_STAFF_ISSUER?.trim().replace(/\/+$/, "");
  if (!issuer) throw new KeycloakStaffError(503, "Staff sign-in is not configured (KC_STAFF_ISSUER)");
  const m = /^(.*)\/realms\/([^/]+)$/.exec(issuer);
  if (!m) throw new KeycloakStaffError(503, "KC_STAFF_ISSUER must end in /realms/<realm>");
  const base = (env.KEYCLOAK_INTERNAL_URL?.trim() || m[1]).replace(/\/+$/, "");
  let u: URL;
  try { u = new URL(base); } catch { throw new KeycloakStaffError(503, "KEYCLOAK_INTERNAL_URL is not a URL"); }
  if (!isAllowedServiceUrl(u)) throw new KeycloakStaffError(503, "Keycloak must be https, or http on a Railway private host");
  return { base, realm: m[2] };
}

let cached: { key: string; token: string; until: number } | null = null;

async function serviceToken(env: Env, fetchImpl: typeof fetch, now: number): Promise<string> {
  const id = env.KC_STAFF_PROVISIONER_ID?.trim(), secret = env.KC_STAFF_PROVISIONER_SECRET;
  if (!id || !secret) throw new KeycloakStaffError(503, "Staff provisioner client is not configured");
  const { base, realm } = realmBase(env);
  const key = `${base}|${realm}|${id}`;
  if (cached && cached.key === key && cached.until > now) return cached.token;
  let r: Response;
  try {
    r = await fetchImpl(`${base}/realms/${encodeURIComponent(realm)}/protocol/openid-connect/token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "client_credentials", client_id: id, client_secret: secret }),
      signal: AbortSignal.timeout(8000),
    });
  } catch { throw new KeycloakStaffError(502, "Couldn't reach Keycloak"); }
  const b = await r.json().catch(() => ({})) as { access_token?: string; expires_in?: number };
  if (!r.ok || !b.access_token) throw new KeycloakStaffError(502, "Keycloak refused the staff provisioner client");
  // Refresh 30 s early; never cache longer than 5 minutes.
  const life = Math.min(Math.max((b.expires_in ?? 60) - 30, 0), 300);
  cached = { key, token: b.access_token, until: now + life * 1000 };
  return b.access_token;
}

/** Which staff sign-in mode the realm enforces now. Read-only. */
export async function getSignInPolicy(
  env: Env = process.env, fetchImpl: typeof fetch = fetch, now: number = Date.now(),
): Promise<SignInPolicy> {
  const token = await serviceToken(env, fetchImpl, now);
  const { base, realm } = realmBase(env);
  let r: Response;
  try {
    r = await fetchImpl(`${base}/admin/realms/${encodeURIComponent(realm)}`, {
      headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(8000),
    });
  } catch { throw new KeycloakStaffError(502, "Couldn't reach Keycloak"); }
  if (r.status === 401 || r.status === 403) {
    cached = null;
    throw new KeycloakStaffError(502, "The staff provisioner client may not read the realm (needs view-realm)");
  }
  if (!r.ok) throw new KeycloakStaffError(502, "Keycloak gave an unexpected answer");
  const realmRep = await r.json() as Record<string, unknown>;
  // Without view-realm Keycloak still answers 200, with a cut-down realm that has no flows.
  if (typeof realmRep.browserFlow !== "string") {
    throw new KeycloakStaffError(502, "The staff provisioner client may not read the realm (needs view-realm)");
  }
  const flow = realmRep.browserFlow;
  const uv = realmRep.webAuthnPolicyPasswordlessUserVerificationRequirement;
  const idle = Number(realmRep.ssoSessionMaxLifespan);
  return {
    mode: FLOWS[flow] ?? "unknown",
    flow,
    passkey_user_verification: typeof uv === "string" ? uv : null,
    passkey_discoverable: realmRep.webAuthnPolicyPasswordlessRequireResidentKey === "Yes",
    session_hours: Number.isFinite(idle) && idle > 0 ? Math.round(idle / 360) / 10 : null,
  };
}

/** Test hook: forget the cached service token. */
export function _resetTokenCache(): void { cached = null; }

// ---------------------------------------------------------------------------------------------
// Staff accounts (ADR 0008 step 3d): the Team page's invite, reset, lookup and sign-out, through
// the same service client (manage-users + view-users). Same results as the ficium-auth module
// (_lib/staff-login.ts) so team.ts keeps one shape. Nobody sees a password or a link: Keycloak
// emails the person a set-up link (execute-actions-email), valid for 24 hours.
// The admin DB has already decided who may do what (four-eyes); these calls only carry it out.
// ---------------------------------------------------------------------------------------------

/** Keycloak manages staff logins once its service client is configured; until then ficium-auth does. */
export const staffAccountsInKeycloak = (env: Env = process.env): boolean =>
  !!(env.KC_STAFF_PROVISIONER_ID?.trim() && env.KC_STAFF_PROVISIONER_SECRET && env.KC_STAFF_ISSUER?.trim());

const LINK_LIFESPAN_S = 86400;
const PASSKEY_TYPES = new Set(["webauthn-passwordless", "webauthn"]);
type KcUser = { id: string; email?: string; username?: string; enabled?: boolean; emailVerified?: boolean; requiredActions?: string[] };

async function admin(env: Env, fetchImpl: typeof fetch, method: string, path: string, body?: unknown, now = Date.now()): Promise<Response> {
  const token = await serviceToken(env, fetchImpl, now);
  const { base, realm } = realmBase(env);
  try {
    return await fetchImpl(`${base}/admin/realms/${encodeURIComponent(realm)}${path}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(8000),
    });
  } catch {
    throw new StaffLoginError(502, "Couldn't reach Keycloak. Nothing was changed");
  }
}

function refused(r: Response, what: string): StaffLoginError {
  if (r.status === 401 || r.status === 403) { cached = null; return new StaffLoginError(502, `Keycloak refused to ${what} (check the staff provisioner client's roles)`); }
  return new StaffLoginError(502, `Keycloak could not ${what} (${r.status})`);
}

async function findUser(email: string, env: Env, f: typeof fetch): Promise<KcUser | null> {
  const r = await admin(env, f, "GET", `/users?email=${encodeURIComponent(email)}&exact=true`);
  if (!r.ok) throw refused(r, "look the person up");
  const users = (await r.json()) as KcUser[];
  return users.find((u) => (u.email ?? "").toLowerCase() === email.toLowerCase()) ?? null;
}

async function credentialTypes(id: string, env: Env, f: typeof fetch): Promise<{ id: string; type: string }[]> {
  const r = await admin(env, f, "GET", `/users/${encodeURIComponent(id)}/credentials`);
  if (!r.ok) throw refused(r, "read the person's sign-in methods");
  return ((await r.json()) as { id: string; type: string }[]).map((c) => ({ id: c.id, type: c.type }));
}

/** The set-up actions for this realm's mode. Unknown mode: ask for both (never weaker). */
async function setupActions(env: Env, f: typeof fetch, passkey: boolean): Promise<string[]> {
  let mode: SignInMode = "unknown";
  try { mode = (await getSignInPolicy(env, f)).mode; } catch { /* view-realm missing: be safe */ }
  const a = ["VERIFY_EMAIL"];
  if (mode !== "passkey_only") a.push("UPDATE_PASSWORD");
  if (passkey) a.push("webauthn-register-passwordless");
  return a;
}

async function sendSetupEmail(id: string, actions: string[], env: Env, f: typeof fetch): Promise<void> {
  const q = new URLSearchParams({ lifespan: String(LINK_LIFESPAN_S) });
  if (env.KC_STAFF_CLIENT?.trim()) q.set("client_id", env.KC_STAFF_CLIENT.trim());
  const r = await admin(env, f, "PUT", `/users/${encodeURIComponent(id)}/execute-actions-email?${q}`, actions);
  if (r.status === 500) throw new StaffLoginError(502, "Keycloak could not send the email (is the staff realm's email set up?)");
  if (!r.ok) throw refused(r, "send the set-up email");
}

async function endSessions(id: string, env: Env, f: typeof fetch): Promise<void> {
  const r = await admin(env, f, "POST", `/users/${encodeURIComponent(id)}/logout`);
  if (!r.ok && r.status !== 404) throw refused(r, "end the person's sessions");
}

/** Approved invite (or re-send): create the account if needed and email the set-up link. */
export async function provisionStaffAccount(
  body: { email: string; username?: string; display_name?: string }, env: Env = process.env, f: typeof fetch = fetch,
): Promise<ProvisionResult> {
  const email = body.email.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new StaffLoginError(400, "That is not an email address");
  let user = await findUser(email, env, f);
  let created = false;
  if (!user) {
    const name = (body.display_name ?? "").trim();
    const [first, ...rest] = name ? name.split(/\s+/) : [email];
    const r = await admin(env, f, "POST", "/users", {
      username: email, email, enabled: true, emailVerified: false, firstName: first, lastName: rest.join(" ") || "-",
    });
    if (!r.ok && r.status !== 409) throw refused(r, "create the account");
    created = r.ok;
    user = await findUser(email, env, f);
    if (!user) throw new StaffLoginError(502, "Keycloak created the account but it could not be found");
  }
  if (!user.enabled) throw new StaffLoginError(409, "This person's Keycloak account is disabled. Ask an identity admin to check it first");
  const hasPasskey = (await credentialTypes(user.id, env, f)).some((c) => PASSKEY_TYPES.has(c.type));
  if (hasPasskey && !(user.requiredActions ?? []).length) return { status: "existing", email_sent: false };
  await sendSetupEmail(user.id, await setupActions(env, f, !hasPasskey), env, f);
  return { status: created ? "created" : "resent", email_sent: true };
}

/** Approved sign-in reset: with reset_mfa the passkeys go too (lost or replaced device). Sessions end. */
export async function resetStaffAccount(
  body: { email: string; reset_mfa: boolean }, env: Env = process.env, f: typeof fetch = fetch,
): Promise<ResetResult> {
  const user = await findUser(body.email.trim().toLowerCase(), env, f);
  if (!user) throw new StaffLoginError(404, "No Keycloak account for that email");
  const creds = await credentialTypes(user.id, env, f);
  let passkeyGone = !creds.some((c) => PASSKEY_TYPES.has(c.type));
  if (body.reset_mfa) {
    for (const c of creds.filter((x) => PASSKEY_TYPES.has(x.type))) {
      const r = await admin(env, f, "DELETE", `/users/${encodeURIComponent(user.id)}/credentials/${encodeURIComponent(c.id)}`);
      if (!r.ok && r.status !== 404) throw refused(r, "remove a passkey");
    }
    passkeyGone = true;
  }
  await endSessions(user.id, env, f);
  const actions = await setupActions(env, f, passkeyGone);
  if (actions.length === 1) actions.push("webauthn-register-passwordless");   // passkey-only mode: reset = new passkey
  await sendSetupEmail(user.id, actions, env, f);
  return { status: "reset", email_sent: true };
}

/** Suspend or disable: end every session now. The admin DB already refuses them; this cuts the browser too. */
export async function signOutStaff(email: string, env: Env = process.env, f: typeof fetch = fetch): Promise<void> {
  const user = await findUser(email.trim().toLowerCase(), env, f);
  if (user) await endSessions(user.id, env, f);
}

/** Sign-in details for the Team page. last_login_at = the most recent session activity, if any. */
export async function lookupStaffAccounts(emails: string[], env: Env = process.env, f: typeof fetch = fetch): Promise<StaffAccount[]> {
  const out: StaffAccount[] = [];
  for (const raw of emails.slice(0, 200)) {
    const email = raw.trim().toLowerCase();
    const u = await findUser(email, env, f);
    if (!u) continue;
    const [creds, sess, brute] = await Promise.all([
      credentialTypes(u.id, env, f),
      admin(env, f, "GET", `/users/${encodeURIComponent(u.id)}/sessions`).then(async (r) => (r.ok ? (await r.json()) as { lastAccess?: number }[] : [])),
      admin(env, f, "GET", `/attack-detection/brute-force/users/${encodeURIComponent(u.id)}`).then(async (r) => (r.ok ? (await r.json()) as { disabled?: boolean } : {})),
    ]);
    const passkey = creds.some((c) => PASSKEY_TYPES.has(c.type));
    const last = Math.max(0, ...sess.map((s) => Number(s.lastAccess) || 0));
    out.push({
      email, username: u.username ?? email,
      activated: !!u.emailVerified && !(u.requiredActions ?? []).length,
      mfa_enabled: passkey, locked: !!brute.disabled, active: !!u.enabled,
      last_login_at: last ? new Date(last).toISOString() : null,
    });
  }
  return out;
}
