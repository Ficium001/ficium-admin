import { describe, it, expect, vi, beforeEach } from "vitest";
import { getSignInPolicy, KeycloakStaffError, _resetTokenCache } from "../_lib/keycloak-staff.js";

const env = {
  KC_STAFF_ISSUER: "https://identity-uat.ficium.net/realms/ficium-staff",
  KEYCLOAK_INTERNAL_URL: "http://ficium-identity.railway.internal:8080",
  KC_STAFF_PROVISIONER_ID: "ficium-staff-provisioner", KC_STAFF_PROVISIONER_SECRET: "s3cret",
};
const realm = (o: Record<string, unknown> = {}) => ({
  browserFlow: "staff passkey", webAuthnPolicyPasswordlessUserVerificationRequirement: "required",
  webAuthnPolicyPasswordlessRequireResidentKey: "Yes", ssoSessionMaxLifespan: 28800, ...o,
});
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json" } });
function fake(realmBody: unknown = realm(), realmStatus = 200) {
  return vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url);
    if (u.endsWith("/protocol/openid-connect/token")) return json({ access_token: "svc", expires_in: 300 });
    if (u.endsWith("/admin/realms/ficium-staff")) {
      expect((init!.headers as Record<string, string>).Authorization).toBe("Bearer svc");
      return json(realmBody, realmStatus);
    }
    return new Response("nope", { status: 404 });
  });
}

describe("keycloak-staff getSignInPolicy (read-only)", () => {
  beforeEach(() => _resetTokenCache());

  it("reads the bound flow over the private address with the service client", async () => {
    const f = fake();
    const p = await getSignInPolicy(env, f as unknown as typeof fetch, 0);
    expect(p).toEqual({ mode: "passkey_only", flow: "staff passkey", passkey_user_verification: "required", passkey_discoverable: true, session_hours: 8 });
    const tokenCall = f.mock.calls[0];
    expect(String(tokenCall[0])).toBe("http://ficium-identity.railway.internal:8080/realms/ficium-staff/protocol/openid-connect/token");
    expect(String((tokenCall[1] as RequestInit).body)).toContain("grant_type=client_credentials");
    expect(String(f.mock.calls[1][0])).toBe("http://ficium-identity.railway.internal:8080/admin/realms/ficium-staff");
  });

  it("maps password + passkey", async () => {
    const p = await getSignInPolicy(env, fake(realm({ browserFlow: "staff browser" })) as unknown as typeof fetch, 0);
    expect(p.mode).toBe("password_and_passkey");
  });

  it("any other flow is unknown, never assumed safe", async () => {
    const p = await getSignInPolicy(env, fake(realm({ browserFlow: "browser" })) as unknown as typeof fetch, 0);
    expect(p.mode).toBe("unknown"); expect(p.flow).toBe("browser");
  });

  it("reports a weak passkey policy as it is", async () => {
    const p = await getSignInPolicy(env, fake(realm({
      webAuthnPolicyPasswordlessUserVerificationRequirement: "preferred", webAuthnPolicyPasswordlessRequireResidentKey: "No",
    })) as unknown as typeof fetch, 0);
    expect(p.passkey_user_verification).toBe("preferred"); expect(p.passkey_discoverable).toBe(false);
  });

  it("only ever reads: no request other than the token is a write", async () => {
    const f = fake();
    await getSignInPolicy(env, f as unknown as typeof fetch, 0);
    for (const [u, init] of f.mock.calls) {
      if (String(u).endsWith("/token")) continue;
      expect((init as RequestInit | undefined)?.method ?? "GET").toBe("GET");
    }
  });

  it("caches the service token, and drops it when refused", async () => {
    const f = fake();
    await getSignInPolicy(env, f as unknown as typeof fetch, 0);
    await getSignInPolicy(env, f as unknown as typeof fetch, 1000);
    expect(f.mock.calls.filter(([u]) => String(u).endsWith("/token"))).toHaveLength(1);
    const g = fake(realm(), 403);
    await expect(getSignInPolicy(env, g as unknown as typeof fetch, 2000)).rejects.toThrow(/view-realm/);
    await expect(getSignInPolicy(env, g as unknown as typeof fetch, 3000)).rejects.toThrow(KeycloakStaffError);
    expect(g.mock.calls.filter(([u]) => String(u).endsWith("/token"))).toHaveLength(1);
  });

  it("a cut-down realm (no view-realm) is an error, not a false alarm", async () => {
    const { browserFlow: _, ...cut } = realm();
    await expect(getSignInPolicy(env, fake(cut) as unknown as typeof fetch, 0)).rejects.toThrow(/needs view-realm/);
  });

  it("refuses plain http outside Railway's private network", async () => {
    await expect(getSignInPolicy({ ...env, KEYCLOAK_INTERNAL_URL: "http://evil.example.com" }, fake() as unknown as typeof fetch, 0))
      .rejects.toThrow(/Railway private host/);
  });

  it("falls back to the issuer's public address", async () => {
    const f = fake();
    await getSignInPolicy({ ...env, KEYCLOAK_INTERNAL_URL: "" }, f as unknown as typeof fetch, 0);
    expect(String(f.mock.calls[0][0])).toMatch(/^https:\/\/identity-uat\.ficium\.net\/realms\//);
  });

  it("is unconfigured without the client or issuer", async () => {
    await expect(getSignInPolicy({ ...env, KC_STAFF_PROVISIONER_SECRET: "" }, fake() as unknown as typeof fetch, 0)).rejects.toThrow(/not configured/);
    await expect(getSignInPolicy({ ...env, KC_STAFF_ISSUER: "" }, fake() as unknown as typeof fetch, 0)).rejects.toThrow(/KC_STAFF_ISSUER/);
  });

  it("a refused service client is an error, not an empty answer", async () => {
    const f = vi.fn(async () => json({ error: "unauthorized_client" }, 401));
    await expect(getSignInPolicy(env, f as unknown as typeof fetch, 0)).rejects.toThrow(/refused/);
  });
});
