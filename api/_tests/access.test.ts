import { describe, it, expect } from "vitest";
import { generateKeyPair, SignJWT, exportJWK, createLocalJWKSet } from "jose";
import { requireStaff, AuthError } from "../_lib/access.js";

const TEAM = "ficium.cloudflareaccess.com", AUD = "aud-123";
const env = { CF_ACCESS_TEAM_DOMAIN: TEAM, CF_ACCESS_AUD: AUD };

async function setup() {
  const { publicKey, privateKey } = await generateKeyPair("RS256");
  const jwk = { ...(await exportJWK(publicKey)), kid: "k1", alg: "RS256" };
  const getKey = createLocalJWKSet({ keys: [jwk] });
  const sign = (claims: Record<string, unknown>, o: { aud?: string; iss?: string; exp?: string } = {}) =>
    new SignJWT({ sub: "cf-user-1", ...claims }).setProtectedHeader({ alg: "RS256", kid: "k1" }).setIssuedAt()
      .setAudience(o.aud ?? AUD).setIssuer(o.iss ?? `https://${TEAM}`).setExpirationTime(o.exp ?? "5m").sign(privateKey);
  return { getKey, sign };
}
const status = async (p: Promise<unknown>) => { try { await p; return 200; } catch (e) { return (e as AuthError).status; } };

describe("requireStaff", () => {
  it("fails closed when Access is not configured", async () => {
    expect(await status(requireStaff({}, {}))).toBe(503);
  });
  it("rejects a request with no Access token", async () => {
    expect(await status(requireStaff({}, env))).toBe(401);
  });
  it("accepts a valid staff token and returns the email from it", async () => {
    const { getKey, sign } = await setup();
    const t = await sign({ email: "KJ@ficium.net" });
    expect(await requireStaff({ "cf-access-jwt-assertion": t }, env, getKey)).toBe("kj@ficium.net");
  });
  it("rejects wrong audience, wrong issuer and expired tokens", async () => {
    const { getKey, sign } = await setup();
    for (const t of [await sign({ email: "a@ficium.net" }, { aud: "other" }),
                     await sign({ email: "a@ficium.net" }, { iss: "https://evil.cloudflareaccess.com" }),
                     await sign({ email: "a@ficium.net" }, { exp: "-1m" })]) {
      expect(await status(requireStaff({ "cf-access-jwt-assertion": t }, env, getKey))).toBe(401);
    }
  });
  it("rejects a token signed by a different key", async () => {
    const { getKey } = await setup();
    const other = await setup();
    const t = await other.sign({ email: "a@ficium.net" });
    expect(await status(requireStaff({ "cf-access-jwt-assertion": t }, env, getKey))).toBe(401);
  });
  it("rejects non-staff email domains", async () => {
    const { getKey, sign } = await setup();
    const t = await sign({ email: "someone@gmail.com" });
    expect(await status(requireStaff({ "cf-access-jwt-assertion": t }, env, getKey))).toBe(403);
  });
  it("never honours the dev bypass on Vercel", async () => {
    const bypass = { ALLOW_DEV_AUTH: "1", DEV_ACTOR: "dev@ficium.net" };
    expect(await requireStaff({}, bypass)).toBe("dev@ficium.net");
    expect(await status(requireStaff({}, { ...bypass, VERCEL: "1" }))).toBe(503);
    expect(await status(requireStaff({}, { ...bypass, VERCEL_ENV: "production" }))).toBe(503);
  });
  it("never honours the dev bypass on Railway or in a production image", async () => {
    const bypass = { ALLOW_DEV_AUTH: "1", DEV_ACTOR: "dev@ficium.net" };
    expect(await status(requireStaff({}, { ...bypass, RAILWAY_ENVIRONMENT_NAME: "production" }))).toBe(503);
    expect(await status(requireStaff({}, { ...bypass, RAILWAY_PROJECT_ID: "p1" }))).toBe(503);
    expect(await status(requireStaff({}, { ...bypass, NODE_ENV: "production" }))).toBe(503);
  });
});

import { requireStaffIdentity } from "../_lib/access.js";
describe("requireStaffIdentity", () => {
  it("returns a namespaced dev subject only outside Vercel", async () => {
    const env = { ALLOW_DEV_AUTH: "1", DEV_ACTOR: "Dev@Ficium.net" };
    expect(await requireStaffIdentity({}, env)).toEqual({ email: "dev@ficium.net", sub: "dev:dev@ficium.net" });
    await expect(requireStaffIdentity({}, { ...env, VERCEL: "1" })).rejects.toMatchObject({ status: 503 });
  });
});

describe("requireStaffIdentity with Access tokens", () => {
  it("returns email + namespaced subject", async () => {
    const { getKey, sign } = await setup();
    const t = await sign({ email: "KJ@ficium.net", sub: "a1b2" });
    expect(await requireStaffIdentity({ "cf-access-jwt-assertion": t }, env, getKey)).toEqual({ email: "kj@ficium.net", sub: "cf-access:a1b2" });
  });
  it("refuses a token without a subject", async () => {
    const { getKey, sign } = await setup();
    const t = await sign({ email: "kj@ficium.net", sub: undefined });
    expect(await status(requireStaffIdentity({ "cf-access-jwt-assertion": t }, env, getKey))).toBe(403);
  });
});

describe("token rejection reasons", () => {
  it("reports why, without token content", async () => {
    const { joseReason } = await import("../_lib/access.js");
    expect(joseReason({ code: "ERR_JWT_CLAIM_VALIDATION_FAILED", claim: "iss" })).toBe("ERR_JWT_CLAIM_VALIDATION_FAILED:iss");
    expect(joseReason(new Error("x"))).toBe("ERR_UNKNOWN");
  });
});

describe("Keycloak staff tokens (realm ficium-staff, ADR 0008 step 3)", () => {
  const ISS = "https://identity-uat.ficium.net/realms/ficium-staff";
  const kcEnv = { KC_STAFF_ISSUER: ISS, KC_STAFF_AUDIENCE: "ficium-admin-portal-api", KC_STAFF_CLIENT: "ficium-admin-portal" };
  const good = { email: "KJ@ficium.net", email_verified: true, azp: "ficium-admin-portal", amr: ["pwd", "hwk"] };
  async function realm() {
    const { publicKey, privateKey } = await generateKeyPair("RS256");
    const jwk = { ...(await exportJWK(publicKey)), kid: "kc1", alg: "RS256" };
    const getKey = createLocalJWKSet({ keys: [jwk] });
    const sign = (claims: Record<string, unknown>, o: { aud?: string; iss?: string; exp?: string } = {}) =>
      new SignJWT({ sub: "kc-user-1", ...claims }).setProtectedHeader({ alg: "RS256", kid: "kc1" }).setIssuedAt()
        .setAudience(o.aud ?? "ficium-admin-portal-api").setIssuer(o.iss ?? ISS).setExpirationTime(o.exp ?? "5m").sign(privateKey);
    return { getKey, sign };
  }
  const bearer = (t: string) => ({ authorization: `Bearer ${t}` });
  const code = async (p: Promise<unknown>) => { try { await p; return "ok"; } catch (e) { return `${(e as AuthError).status}:${(e as AuthError).code ?? ""}`; } };

  it("accepts a passkey sign-in from this site's client and namespaces the subject", async () => {
    const { getKey, sign } = await realm();
    const id = await requireStaffIdentity(bearer(await sign(good)), kcEnv, getKey);
    expect(id).toEqual({ email: "kj@ficium.net", sub: "keycloak:kc-user-1" });
  });

  it("refuses a sign-in without a passkey", async () => {
    const { getKey, sign } = await realm();
    for (const amr of [["pwd"], ["pwd", "otp"], undefined]) {
      expect(await code(requireStaffIdentity(bearer(await sign({ ...good, amr })), kcEnv, getKey))).toBe("403:PASSKEY_REQUIRED");
    }
  });

  it("refuses a token for the other admin site (audience or client)", async () => {
    const { getKey, sign } = await realm();
    expect(await code(requireStaffIdentity(bearer(await sign(good, { aud: "ficium-admin-app-api" })), kcEnv, getKey))).toMatch(/^401/);
    expect(await code(requireStaffIdentity(bearer(await sign({ ...good, azp: "ficium-admin-app" })), kcEnv, getKey))).toMatch(/^403/);
  });

  it("refuses an unverified email, a non-staff domain, a wrong issuer and an expired token", async () => {
    const { getKey, sign } = await realm();
    expect(await code(requireStaffIdentity(bearer(await sign({ ...good, email_verified: false })), kcEnv, getKey))).toMatch(/^403/);
    expect(await code(requireStaffIdentity(bearer(await sign({ ...good, email: "a@gmail.com" })), kcEnv, getKey))).toMatch(/^403/);
    expect(await code(requireStaffIdentity(bearer(await sign(good, { iss: "https://identity-uat.ficium.net/realms/ficium" })), kcEnv, getKey))).toMatch(/^401/);
    expect(await code(requireStaffIdentity(bearer(await sign(good, { exp: "-1m" })), kcEnv, getKey))).toMatch(/^401/);
  });

  it("a bank user's token (realm ficium) is never a staff token", async () => {
    const { getKey, sign } = await realm();
    const bank = await sign({ ...good, azp: "ficium-portal" }, { iss: "https://identity-uat.ficium.net/realms/ficium", aud: "ficium-portal-api" });
    expect(await code(requireStaffIdentity(bearer(bank), kcEnv, getKey))).toMatch(/^401/);
  });

  it("fails closed without the audience and client settings", async () => {
    const { getKey, sign } = await realm();
    expect(await code(requireStaffIdentity(bearer(await sign(good)), { KC_STAFF_ISSUER: ISS }, getKey))).toMatch(/^503/);
  });

  it("refuses a public JWKS address that is plain http outside Railway", async () => {
    const { sign } = await realm();
    const env = { ...kcEnv, KEYCLOAK_INTERNAL_URL: "http://evil.example:8080" };
    expect(await code(requireStaffIdentity(bearer(await sign(good)), env))).toMatch(/^503/);
  });

  it("a ficium-auth token is never accepted, even if FICIUM_AUTH_URL is still set", async () => {
    const kc = await realm();
    const { publicKey, privateKey } = await generateKeyPair("RS256");
    const faKey = createLocalJWKSet({ keys: [{ ...(await exportJWK(publicKey)), kid: "fa1", alg: "RS256" }] });
    const faToken = await new SignJWT({ sub: "fa-user-1", email: "kj@ficium.net",
      institution_id: "00000000-0000-0000-0000-000000000001", user_role: "super_admin", amr: ["pwd", "mfa"] })
      .setProtectedHeader({ alg: "RS256", kid: "fa1" }).setIssuedAt().setAudience("ficium-portal")
      .setIssuer("ficium-auth").setExpirationTime("5m").sign(privateKey);
    const env = { ...kcEnv, FICIUM_AUTH_URL: "https://auth-uat.ficium.net" };
    expect(await code(requireStaffIdentity(bearer(faToken), env, faKey, kc.getKey))).toMatch(/^401/);
    expect(await requireStaffIdentity(bearer(await kc.sign(good)), env, faKey, kc.getKey))
      .toEqual({ email: "kj@ficium.net", sub: "keycloak:kc-user-1" });
  });

});
