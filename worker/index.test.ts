// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import worker, { RT_COOKIE, TX_COOKIE, pkceChallenge, safeReturn, type Env } from "./index"

const ORIGIN = "https://admin-portal-uat.ficium.net"
const ISSUER = "https://identity-uat.ficium.net/realms/ficium-staff"
const KEY = btoa(String.fromCharCode(...new Uint8Array(32).map((_, i) => i + 1)))

function env(over: Partial<Env> = {}): Env {
  return {
    ASSETS: { fetch: async () => new Response("asset", { status: 200 }) },
    KC_ISSUER: ISSUER, KC_CLIENT_ID: "ficium-admin-portal", KC_CLIENT_SECRET: "s3cret", SESSION_KEY: KEY,
    ...over,
  }
}

function idToken(claims: Record<string, unknown>): string {
  const p = btoa(JSON.stringify(claims)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")
  return `e30.${p}.sig`
}

function cookieValue(res: Response, name: string): string | null {
  for (const c of res.headers.getSetCookie()) {
    if (c.startsWith(`${name}=`)) return c.slice(name.length + 1).split(";")[0]
  }
  return null
}

function setCookie(res: Response, name: string): string | undefined {
  return res.headers.getSetCookie().find((c) => c.startsWith(`${name}=`))
}

type Call = { url: string; body: URLSearchParams; auth: string | null }
let calls: Call[]
let tokenReply: (form: URLSearchParams) => Response

beforeEach(() => {
  calls = []
  tokenReply = () => new Response("{}", { status: 500 })
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const body = new URLSearchParams(init.body as URLSearchParams)
    calls.push({ url, body, auth: new Headers(init.headers).get("authorization") })
    if (url.endsWith("/token")) return tokenReply(body)
    return new Response(null, { status: 204 })
  })
})
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers() })

async function startLogin(ret = "/deals/42") {
  const res = await worker.fetch(new Request(`${ORIGIN}/sso/login?return=${encodeURIComponent(ret)}`), env())
  const loc = new URL(res.headers.get("location")!)
  return { res, loc, tx: cookieValue(res, TX_COOKIE)! }
}

function okTokens(nonce: string, extra: Record<string, unknown> = {}) {
  return new Response(JSON.stringify({
    access_token: "AT", expires_in: 300, refresh_token: "RT-1", refresh_expires_in: 1800,
    id_token: idToken({ iss: ISSUER, aud: "ficium-admin-portal", nonce, amr: ["pwd", "hwk"], ...extra }),
  }), { status: 200 })
}

async function finish(loc: URL, tx: string, state = loc.searchParams.get("state")!) {
  return worker.fetch(new Request(`${ORIGIN}/sso/callback?code=abc&state=${state}`,
    { headers: { cookie: `${TX_COOKIE}=${tx}` } }), env())
}

describe("off by default", () => {
  it("serves the site for every non-/sso path, /auth/* included (ficium-auth's, via the Tunnel)", async () => {
    const res = await worker.fetch(new Request(`${ORIGIN}/deals`), env({ KC_ISSUER: undefined }))
    expect(await res.text()).toBe("asset")
  })
  it("answers 404 on /sso/* until every setting is present", async () => {
    for (const missing of ["KC_ISSUER", "KC_CLIENT_ID", "KC_CLIENT_SECRET", "SESSION_KEY"] as const) {
      const res = await worker.fetch(new Request(`${ORIGIN}/sso/login`), env({ [missing]: undefined }))
      expect(res.status).toBe(404)
    }
  })
  it("refuses a session key that is not 32 bytes", async () => {
    const res = await worker.fetch(new Request(`${ORIGIN}/sso/login`), env({ SESSION_KEY: btoa("short") }))
    expect(res.status).toBe(404)
  })
})

describe("sign-in", () => {
  it("sends the browser to Keycloak with PKCE S256, state and nonce", async () => {
    const { res, loc, tx } = await startLogin()
    expect(res.status).toBe(302)
    expect(loc.origin + loc.pathname).toBe(`${ISSUER}/protocol/openid-connect/auth`)
    expect(loc.searchParams.get("client_id")).toBe("ficium-admin-portal")
    expect(loc.searchParams.get("redirect_uri")).toBe(`${ORIGIN}/sso/callback`)
    expect(loc.searchParams.get("code_challenge_method")).toBe("S256")
    expect(loc.searchParams.get("state")).toMatch(/^[\w-]{43}$/)
    expect(loc.searchParams.get("nonce")).toMatch(/^[\w-]{43}$/)
    expect(tx).toBeTruthy()
    const c = setCookie(res, TX_COOKIE)!
    for (const attr of ["HttpOnly", "Secure", "SameSite=Lax", "Path=/", "Max-Age=600"]) expect(c).toContain(attr)
    expect(res.headers.get("cache-control")).toBe("no-store")
  })

  it("completes: code + verifier for tokens, refresh token in an encrypted HttpOnly Strict cookie", async () => {
    const { loc, tx } = await startLogin()
    const nonce = loc.searchParams.get("nonce")!
    tokenReply = () => okTokens(nonce)
    const res = await finish(loc, tx)

    expect(res.status).toBe(302)
    expect(res.headers.get("location")).toBe("/deals/42")
    const call = calls.find((c) => c.url.endsWith("/token"))!
    expect(call.body.get("grant_type")).toBe("authorization_code")
    expect(call.body.get("redirect_uri")).toBe(`${ORIGIN}/sso/callback`)
    expect(await pkceChallenge(call.body.get("code_verifier")!)).toBe(loc.searchParams.get("code_challenge"))
    expect(call.auth).toBe(`Basic ${btoa("ficium-admin-portal:s3cret")}`)

    const rt = setCookie(res, RT_COOKIE)!
    for (const attr of ["HttpOnly", "Secure", "SameSite=Strict", "Path=/", "Max-Age=1800"]) expect(rt).toContain(attr)
    expect(rt).not.toContain("RT-1")                              // encrypted, not the raw token
    expect(setCookie(res, TX_COOKIE)).toContain("Max-Age=0")      // one-time
    expect(res.headers.get("location")).not.toContain("AT")      // no token in the URL
  })

  it("refuses a wrong state", async () => {
    const { loc, tx } = await startLogin()
    tokenReply = () => okTokens(loc.searchParams.get("nonce")!)
    const res = await finish(loc, tx, "x".repeat(43))
    expect(res.headers.get("location")).toBe("/?signin_error=signin_expired")
    expect(setCookie(res, RT_COOKIE)).toBeUndefined()
    expect(calls).toHaveLength(0)
  })

  it("refuses a tampered transaction cookie", async () => {
    const { loc, tx } = await startLogin()
    const bad = tx.slice(0, -2) + (tx.endsWith("A") ? "BB" : "AA")
    const res = await finish(loc, bad)
    expect(res.headers.get("location")).toBe("/?signin_error=signin_expired")
    expect(calls).toHaveLength(0)
  })

  it("refuses a nonce, issuer or audience that does not match", async () => {
    for (const extra of [{ nonce: "other" }, { iss: "https://evil.example/realms/ficium" }, { aud: "someone-else" }]) {
      const { loc, tx } = await startLogin()
      tokenReply = () => okTokens(loc.searchParams.get("nonce")!, extra)
      const res = await finish(loc, tx)
      expect(res.headers.get("location")).toBe("/?signin_error=signin_failed")
      expect(setCookie(res, RT_COOKIE)).toBeUndefined()
    }
  })

  it("refuses a sign-in without a passkey (amr has no hwk)", async () => {
    for (const extra of [{ amr: ["pwd"] }, { amr: ["pwd", "otp"] }, { amr: undefined }, { amr: "hwk" }]) {
      const { loc, tx } = await startLogin()
      tokenReply = () => okTokens(loc.searchParams.get("nonce")!, extra)
      const res = await finish(loc, tx)
      expect(res.headers.get("location")).toBe("/?signin_error=passkey_required")
      expect(setCookie(res, RT_COOKIE)).toBeUndefined()
    }
  })

  it("uses its own cookie names, not the bank portal's", () => {
    expect(TX_COOKIE).toBe("__Host-fa-tx")
    expect(RT_COOKIE).toBe("__Host-fa-rt")
  })

  it("refuses a sign-in older than 10 minutes", async () => {
    vi.useFakeTimers({ toFake: ["Date"] })
    const { loc, tx } = await startLogin()
    vi.setSystemTime(Date.now() + 601_000)
    const res = await finish(loc, tx)
    expect(res.headers.get("location")).toBe("/?signin_error=signin_expired")
  })

  it("passes on a cancelled sign-in without calling Keycloak", async () => {
    const res = await worker.fetch(new Request(`${ORIGIN}/sso/callback?error=access_denied`), env())
    expect(res.headers.get("location")).toBe("/?signin_error=signin_cancelled")
    expect(calls).toHaveLength(0)
  })

  it("only ever returns to a path on this site", () => {
    expect(safeReturn("/deals")).toBe("/deals")
    for (const bad of [null, "", "//evil.example", "https://evil.example", "/\\evil.example", "deals"]) {
      expect(safeReturn(bad)).toBe("/")
    }
  })
})

describe("refresh and logout", () => {
  async function signedIn(): Promise<string> {
    const { loc, tx } = await startLogin()
    tokenReply = () => okTokens(loc.searchParams.get("nonce")!)
    return cookieValue(await finish(loc, tx), RT_COOKIE)!
  }
  const post = (path: string, rt: string | null, headers: Record<string, string> = { origin: ORIGIN, "x-ficium-auth": "1" }) =>
    new Request(`${ORIGIN}${path}`, { method: "POST", headers: { ...headers, ...(rt ? { cookie: `${RT_COOKIE}=${rt}` } : {}) } })

  it("returns a new access token and rotates the cookie", async () => {
    const rt = await signedIn()
    calls = []
    tokenReply = () => new Response(JSON.stringify({ access_token: "AT-2", expires_in: 300, refresh_token: "RT-2", refresh_expires_in: 1700 }))
    const res = await worker.fetch(post("/sso/refresh", rt), env())
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ access_token: "AT-2", expires_in: 300, token_type: "Bearer" })
    expect(calls[0].body.get("refresh_token")).toBe("RT-1")        // decrypted server-side only
    expect(setCookie(res, RT_COOKIE)).toContain("Max-Age=1700")
  })

  it("refuses a cross-site or header-less POST", async () => {
    const rt = await signedIn()
    const bad: Record<string, string>[] = [{ origin: "https://evil.example", "x-ficium-auth": "1" }, { origin: ORIGIN }, { "x-ficium-auth": "1" }]
    for (const h of bad) {
      expect((await worker.fetch(post("/sso/refresh", rt, h), env())).status).toBe(403)
      expect((await worker.fetch(post("/sso/logout", rt, h), env())).status).toBe(403)
    }
    expect((await worker.fetch(new Request(`${ORIGIN}/sso/refresh`, { headers: { origin: ORIGIN, "x-ficium-auth": "1" } }), env())).status).toBe(403)
  })

  it("ends the session when Keycloak refuses the refresh token", async () => {
    const rt = await signedIn()
    tokenReply = () => new Response('{"error":"invalid_grant"}', { status: 400 })
    const res = await worker.fetch(post("/sso/refresh", rt), env())
    expect(res.status).toBe(401)
    expect(setCookie(res, RT_COOKIE)).toContain("Max-Age=0")
  })

  it("401 with no cookie or a forged one", async () => {
    expect((await worker.fetch(post("/sso/refresh", null), env())).status).toBe(401)
    expect((await worker.fetch(post("/sso/refresh", "forged"), env())).status).toBe(401)
  })

  it("a cookie sealed for one purpose cannot be used for the other", async () => {
    const { tx } = await startLogin()
    expect((await worker.fetch(post("/sso/refresh", tx), env())).status).toBe(401)
  })

  it("Keycloak down is 502, not a sign-out", async () => {
    const rt = await signedIn()
    tokenReply = () => new Response("", { status: 503 })
    const res = await worker.fetch(post("/sso/refresh", rt), env())
    expect(res.status).toBe(502)
    expect(setCookie(res, RT_COOKIE)).toBeUndefined()
  })

  it("logout ends the Keycloak session and clears the cookie", async () => {
    const rt = await signedIn()
    calls = []
    const res = await worker.fetch(post("/sso/logout", rt), env())
    expect(res.status).toBe(204)
    expect(calls[0].url).toBe(`${ISSUER}/protocol/openid-connect/logout`)
    expect(calls[0].body.get("refresh_token")).toBe("RT-1")
    expect(setCookie(res, RT_COOKIE)).toContain("Max-Age=0")
  })
})
