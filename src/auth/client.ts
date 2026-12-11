/**
 * Staff sign-in: Keycloak's ficium-staff realm (ADR 0008; ficium-auth retired 11 Dec 2026).
 * The site's Worker holds the session (/sso/*, refresh token in an HttpOnly cookie); the page
 * keeps only the 5-minute access token in memory (never localStorage). Sign-in is a redirect
 * to Keycloak, which requires a passkey.
 */

let token: string | null = null;
let refreshing: Promise<string | null> | null = null;
const listeners = new Set<() => void>();
export const onAuthChange = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
const set = (t: string | null) => { token = t; listeners.forEach((f) => f()); };

export class AuthFailure extends Error { constructor(public status: number, message: string) { super(message); } }

type TokenResponse = { access_token?: string };

/** For display/routing only — the server verifies every request. */
export type Claims = { email?: string; amr?: string[]; exp?: number };
export function claims(): Claims | null {
  if (!token) return null;
  try { return JSON.parse(atob(token.split(".")[1]!.replace(/-/g, "+").replace(/_/g, "/"))) as Claims; } catch { return null; }
}
/** Keycloak's staff realm marks a passkey as "hwk". */
export const hasMfa = () => !!claims()?.amr?.includes("hwk");

/** Leave for the sign-in page; we come back to the same path. */
export function startKeycloakSignIn(returnTo: string = location.pathname + location.search): void {
  location.assign(`/sso/login?return=${encodeURIComponent(returnTo)}`);
}

async function ssoPost(path: "refresh" | "logout"): Promise<Response> {
  return fetch(`/sso/${path}`, { method: "POST", credentials: "same-origin", headers: { "x-ficium-auth": "1" } });
}
export const isSignedIn = () => token !== null;

/** One refresh at a time; null when there is no valid session. */
export function refresh(): Promise<string | null> {
  refreshing ??= ssoPost("refresh")
    .then(async (r) => { set(r.ok ? ((await r.json()) as TokenResponse).access_token ?? null : null); return token; })
    .catch(() => { set(null); return null; })
    .finally(() => { refreshing = null; });
  return refreshing;
}

export async function logout(): Promise<void> {
  try { await ssoPost("logout"); } finally { set(null); }
}

/**
 * fetch() for this app's /api: adds the bearer token, refreshes once on 401.
 * A 403 with code MFA_REQUIRED is surfaced so the gate can start enrolment.
 */
export async function apiFetch(input: string, init: RequestInit = {}): Promise<Response> {
  const go = () => fetch(input, { ...init, credentials: "same-origin",
    headers: { ...(init.headers as Record<string, string> | undefined), ...(token ? { Authorization: `Bearer ${token}` } : {}) } });
  let r = await go();
  if (r.status === 401 && (await refresh())) r = await go();
  if (r.status === 401) set(null);
  return r;
}
