import { describe, it, expect, beforeEach } from "vitest";
import {
  provisionStaffAccount, resetStaffAccount, lookupStaffAccounts, signOutStaff, staffAccountsInKeycloak, _resetTokenCache,
} from "../_lib/keycloak-staff.js";
import { StaffLoginError } from "../_lib/staff-login.js";

const env = {
  KC_STAFF_ISSUER: "https://identity-uat.ficium.net/realms/ficium-staff",
  KEYCLOAK_INTERNAL_URL: "http://ficium-identity.railway.internal:8080",
  KC_STAFF_PROVISIONER_ID: "ficium-staff-provisioner", KC_STAFF_PROVISIONER_SECRET: "s3cret", KC_STAFF_CLIENT: "ficium-admin-app",
};
type U = { id: string; email: string; username: string; enabled: boolean; emailVerified: boolean; requiredActions: string[]; creds: { id: string; type: string }[]; sessions: { lastAccess: number }[]; locked?: boolean };

/** In-memory Keycloak admin API: just what the staff module calls. */
function fakeKc(opts: { flow?: string | null; smtpFails?: boolean } = {}) {
  const users: U[] = [];
  const calls: { method: string; path: string; body?: unknown }[] = [];
  const emails: { id: string; actions: string[]; query: URLSearchParams }[] = [];
  const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json" } });
  const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
    const u = new URL(String(url)); const method = init?.method ?? "GET";
    const body = init?.body && typeof init.body === "string" ? JSON.parse(init.body) : undefined;
    if (u.pathname.endsWith("/protocol/openid-connect/token")) return json({ access_token: "svc", expires_in: 300 });
    const p = u.pathname.replace("/admin/realms/ficium-staff", "");
    calls.push({ method, path: p + u.search, body });
    if (p === "" && method === "GET") return opts.flow === null ? json({ realm: "ficium-staff" }) : json({ browserFlow: opts.flow ?? "staff browser", webAuthnPolicyPasswordlessRequireResidentKey: "Yes", webAuthnPolicyPasswordlessUserVerificationRequirement: "required" });
    if (p === "/users" && method === "GET") return json(users.filter((x) => x.email === u.searchParams.get("email")));
    if (p === "/users" && method === "POST") {
      if (users.some((x) => x.email === body.email)) return json({}, 409);
      users.push({ id: `id-${users.length + 1}`, email: body.email, username: body.username, enabled: true, emailVerified: false, requiredActions: [], creds: [], sessions: [] });
      return new Response(null, { status: 201 });
    }
    const m = /^\/users\/([^/]+)(\/.*)?$/.exec(p); const usr = m && users.find((x) => x.id === decodeURIComponent(m[1]));
    if (m && !usr) return json({}, 404);
    if (usr && m![2] === "/credentials" && method === "GET") return json(usr.creds);
    if (usr && m![2]?.startsWith("/credentials/") && method === "DELETE") { usr.creds = usr.creds.filter((c) => c.id !== m![2].split("/")[2]); return new Response(null, { status: 204 }); }
    if (usr && m![2] === "/execute-actions-email") { if (opts.smtpFails) return json({}, 500); emails.push({ id: usr.id, actions: body, query: u.searchParams }); return new Response(null, { status: 204 }); }
    if (usr && m![2] === "/logout") { usr.sessions = []; return new Response(null, { status: 204 }); }
    if (usr && m![2] === "/sessions") return json(usr.sessions);
    const bf = /^\/attack-detection\/brute-force\/users\/(.+)$/.exec(p);
    if (bf) return json({ disabled: !!users.find((x) => x.id === bf[1])?.locked });
    return json({}, 404);
  }) as unknown as typeof fetch;
  return { users, calls, emails, fetchImpl };
}
const add = (k: ReturnType<typeof fakeKc>, o: Partial<U> & { email: string }) => {
  const u: U = { id: `id-${k.users.length + 1}`, username: o.email, enabled: true, emailVerified: true, requiredActions: [], creds: [], sessions: [], ...o };
  k.users.push(u); return u;
};

describe("Keycloak staff accounts", () => {
  beforeEach(() => _resetTokenCache());

  it("switches on only when the service client and issuer are all set", () => {
    expect(staffAccountsInKeycloak(env)).toBe(true);
    expect(staffAccountsInKeycloak({ ...env, KC_STAFF_PROVISIONER_SECRET: "" })).toBe(false);
    expect(staffAccountsInKeycloak({ ...env, KC_STAFF_ISSUER: " " })).toBe(false);
  });

  it("approved invite: creates the account and emails verify + password + passkey (password mode), 24 h link", async () => {
    const k = fakeKc({ flow: "staff browser" });
    const r = await provisionStaffAccount({ email: "Ana@Ficium.net", display_name: "Ana Maria Lopes" }, env, k.fetchImpl);
    expect(r).toEqual({ status: "created", email_sent: true });
    expect(k.users[0]).toMatchObject({ email: "ana@ficium.net", username: "ana@ficium.net", emailVerified: false });
    expect(k.calls.find((c) => c.method === "POST" && c.path === "/users")?.body).toMatchObject({ firstName: "Ana", lastName: "Maria Lopes" });
    expect(k.emails[0].actions).toEqual(["VERIFY_EMAIL", "UPDATE_PASSWORD", "webauthn-register-passwordless"]);
    expect(k.emails[0].query.get("lifespan")).toBe("86400"); expect(k.emails[0].query.get("client_id")).toBe("ficium-admin-app");
  });

  it("passkey-only realm: no password is ever asked for", async () => {
    const k = fakeKc({ flow: "staff passkey" });
    await provisionStaffAccount({ email: "ana@ficium.net" }, env, k.fetchImpl);
    expect(k.emails[0].actions).toEqual(["VERIFY_EMAIL", "webauthn-register-passwordless"]);
  });

  it("mode unreadable (no view-realm): asks for both, never weaker", async () => {
    const k = fakeKc({ flow: null });
    await provisionStaffAccount({ email: "ana@ficium.net" }, env, k.fetchImpl);
    expect(k.emails[0].actions).toEqual(["VERIFY_EMAIL", "UPDATE_PASSWORD", "webauthn-register-passwordless"]);
  });

  it("someone already set up is left alone: no email, no change", async () => {
    const k = fakeKc(); add(k, { email: "kj@ficium.net", creds: [{ id: "c1", type: "webauthn-passwordless" }] });
    expect(await provisionStaffAccount({ email: "kj@ficium.net" }, env, k.fetchImpl)).toEqual({ status: "existing", email_sent: false });
    expect(k.emails).toHaveLength(0); expect(k.calls.some((c) => c.method !== "GET")).toBe(false);
  });

  it("re-send: an account without a passkey gets the link again", async () => {
    const k = fakeKc(); add(k, { email: "ana@ficium.net", emailVerified: false });
    expect(await provisionStaffAccount({ email: "ana@ficium.net" }, env, k.fetchImpl)).toEqual({ status: "resent", email_sent: true });
    expect(k.users).toHaveLength(1);
  });

  it("a disabled Keycloak account is not silently revived", async () => {
    const k = fakeKc(); add(k, { email: "ana@ficium.net", enabled: false });
    await expect(provisionStaffAccount({ email: "ana@ficium.net" }, env, k.fetchImpl)).rejects.toMatchObject({ status: 409 });
    expect(k.emails).toHaveLength(0);
  });

  it("refuses a malformed email before calling Keycloak", async () => {
    const k = fakeKc();
    await expect(provisionStaffAccount({ email: "not-an-email" }, env, k.fetchImpl)).rejects.toMatchObject({ status: 400 });
    expect(k.calls).toHaveLength(0);
  });

  it("email failure surfaces (so the approval rolls back)", async () => {
    const k = fakeKc({ smtpFails: true });
    await expect(provisionStaffAccount({ email: "ana@ficium.net" }, env, k.fetchImpl)).rejects.toThrow(/could not send the email/);
  });

  it("approved reset with lost device: passkeys removed, sessions ended, new passkey link", async () => {
    const k = fakeKc({ flow: "staff browser" });
    const u = add(k, { email: "ana@ficium.net", creds: [{ id: "p", type: "password" }, { id: "w1", type: "webauthn-passwordless" }, { id: "w2", type: "webauthn" }], sessions: [{ lastAccess: 1 }] });
    expect(await resetStaffAccount({ email: "ana@ficium.net", reset_mfa: true }, env, k.fetchImpl)).toEqual({ status: "reset", email_sent: true });
    expect(u.creds.map((c) => c.type)).toEqual(["password"]); expect(u.sessions).toHaveLength(0);
    expect(k.emails[0].actions).toEqual(["VERIFY_EMAIL", "UPDATE_PASSWORD", "webauthn-register-passwordless"]);
  });

  it("password reset keeps the passkey", async () => {
    const k = fakeKc({ flow: "staff browser" });
    const u = add(k, { email: "ana@ficium.net", creds: [{ id: "w1", type: "webauthn-passwordless" }] });
    await resetStaffAccount({ email: "ana@ficium.net", reset_mfa: false }, env, k.fetchImpl);
    expect(u.creds).toHaveLength(1); expect(k.emails[0].actions).toEqual(["VERIFY_EMAIL", "UPDATE_PASSWORD"]);
  });

  it("passkey-only realm: a reset always means a new passkey", async () => {
    const k = fakeKc({ flow: "staff passkey" }); add(k, { email: "ana@ficium.net", creds: [{ id: "w1", type: "webauthn-passwordless" }] });
    await resetStaffAccount({ email: "ana@ficium.net", reset_mfa: false }, env, k.fetchImpl);
    expect(k.emails[0].actions).toEqual(["VERIFY_EMAIL", "webauthn-register-passwordless"]);
  });

  it("reset for an unknown email is a 404, nothing sent", async () => {
    const k = fakeKc();
    await expect(resetStaffAccount({ email: "nobody@ficium.net", reset_mfa: true }, env, k.fetchImpl)).rejects.toBeInstanceOf(StaffLoginError);
    expect(k.emails).toHaveLength(0);
  });

  it("sign-out ends every session; an unknown email is a no-op", async () => {
    const k = fakeKc(); const u = add(k, { email: "ana@ficium.net", sessions: [{ lastAccess: 5 }] });
    await signOutStaff("ANA@ficium.net", env, k.fetchImpl); expect(u.sessions).toHaveLength(0);
    await expect(signOutStaff("ghost@ficium.net", env, k.fetchImpl)).resolves.toBeUndefined();
  });

  it("lookup: passkey, set-up done, locked, last activity", async () => {
    const k = fakeKc();
    add(k, { email: "kj@ficium.net", creds: [{ id: "w", type: "webauthn-passwordless" }], sessions: [{ lastAccess: Date.UTC(2026, 11, 11, 7) }, { lastAccess: 1 }] });
    add(k, { email: "ana@ficium.net", emailVerified: false, requiredActions: ["webauthn-register-passwordless"], locked: true });
    const out = await lookupStaffAccounts(["kj@ficium.net", "ana@ficium.net", "ghost@ficium.net"], env, k.fetchImpl);
    expect(out).toEqual([
      { email: "kj@ficium.net", username: "kj@ficium.net", activated: true, mfa_enabled: true, locked: false, active: true, last_login_at: "2026-12-11T07:00:00.000Z" },
      { email: "ana@ficium.net", username: "ana@ficium.net", activated: false, mfa_enabled: false, locked: true, active: true, last_login_at: null },
    ]);
    expect(k.calls.every((c) => c.method === "GET")).toBe(true);
  });
});
