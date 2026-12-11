/**
 * Read-only view of the Keycloak staff realm (ADR 0008), through the service client
 * `ficium-staff-provisioner` (client credentials; realm-management view-realm). Used to show
 * which staff sign-in mode is in force. This API cannot change it: switching modes is a
 * reviewed change to the realm (ficium-identity, decided 11 Dec 2026), because the only
 * Keycloak right that could would also let a compromised API weaken staff sign-in.
 *
 *   KC_STAFF_ISSUER                 https://<keycloak>/realms/ficium-staff
 *   KEYCLOAK_INTERNAL_URL           (optional) private address, e.g. http://ficium-identity.railway.internal:8080
 *   KC_STAFF_PROVISIONER_ID/_SECRET the service client
 */
import { isAllowedServiceUrl } from "./service-url.js";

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
