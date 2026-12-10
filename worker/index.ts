// =============================================================
// ficium-admin Worker: staff sign-in through Keycloak (ADR 0008 step 3)
//
// Only /sso/* reaches this code (wrangler assets.run_worker_first); every
// other path is the static site. /sso, not /auth: on the admin hosts the
// Tunnel still sends /auth/* to ficium-auth until it retires, so both can
// run side by side and switching is one setting (config.js "auth").
//
//   GET  /sso/login?return=/path   start sign-in (PKCE S256, state, nonce)
//   GET  /sso/callback             Keycloak returns here; code -> tokens
//   POST /sso/refresh              new access token from the cookie
//   POST /sso/logout               end the Keycloak session, drop the cookie
//
// Realm ficium-staff requires a passkey; the callback refuses a sign-in whose
// ID token does not show one (amr "hwk"), and the admin APIs check it again.
// The refresh token never reaches page JavaScript: HttpOnly, Secure,
// SameSite=Strict, __Host- cookie, sealed with AES-256-GCM (SESSION_KEY).
// Each site (app, portal) has its own client and its own SESSION_KEY.
//
// Off unless all four settings are present: KC_ISSUER, KC_CLIENT_ID
// (vars, public) and KC_CLIENT_SECRET, SESSION_KEY (secrets, from Doppler).
// =============================================================

export interface Env {
  ASSETS: { fetch(request: Request): Promise<Response> }
  KC_ISSUER?: string          // https://identity-uat.ficium.net/realms/ficium-staff
  KC_CLIENT_ID?: string       // ficium-admin-app | ficium-admin-portal
  KC_CLIENT_SECRET?: string   // secret
  SESSION_KEY?: string        // secret: base64 of 32 random bytes
}

type Cfg = { issuer: string; clientId: string; clientSecret: string; key: CryptoKey }

export const TX_COOKIE = "__Host-fa-tx"
export const RT_COOKIE = "__Host-fa-rt"
const TX_MAX_AGE_S = 600
const CSRF_HEADER = "x-ficium-auth"

// ── small helpers ───────────────────────────────────────────────

const enc = new TextEncoder()
const dec = new TextDecoder()

export function b64url(bytes: Uint8Array): string {
  let s = ""
  for (const b of bytes) s += String.fromCharCode(b)
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")
}

function fromB64url(s: string): Uint8Array {
  const b = atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4))
  return Uint8Array.from(b, (c) => c.charCodeAt(0))
}

function random(n: number): string {
  return b64url(crypto.getRandomValues(new Uint8Array(n)))
}

export async function pkceChallenge(verifier: string): Promise<string> {
  return b64url(new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(verifier))))
}

function sameString(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let d = 0
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return d === 0
}

/** Only a path on this site: "/x", never "//host", "/\host" or a full URL. */
export function safeReturn(value: string | null): string {
  if (!value || !value.startsWith("/") || value.startsWith("//") || value.includes("\\")) return "/"
  return value
}

async function seal(key: CryptoKey, name: string, value: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const ct = new Uint8Array(await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: enc.encode(name) }, key, enc.encode(value)))
  const out = new Uint8Array(iv.length + ct.length)
  out.set(iv); out.set(ct, iv.length)
  return b64url(out)
}

async function open(key: CryptoKey, name: string, sealed: string): Promise<string | null> {
  try {
    const raw = fromB64url(sealed)
    const pt = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: raw.slice(0, 12), additionalData: enc.encode(name) }, key, raw.slice(12))
    return dec.decode(pt)
  } catch {
    return null          // tampered, wrong key, or not ours
  }
}

function readCookie(req: Request, name: string): string | null {
  for (const part of (req.headers.get("cookie") ?? "").split(";")) {
    const i = part.indexOf("=")
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim()
  }
  return null
}

function cookie(name: string, value: string, maxAge: number, sameSite: "Lax" | "Strict"): string {
  return `${name}=${value}; Max-Age=${maxAge}; Path=/; HttpOnly; Secure; SameSite=${sameSite}`
}

const clear = (name: string, sameSite: "Lax" | "Strict") => cookie(name, "", 0, sameSite)

function noStore(init: ResponseInit = {}): Headers {
  const h = new Headers(init.headers)
  h.set("cache-control", "no-store")
  h.set("referrer-policy", "no-referrer")
  return h
}

function redirect(location: string, cookies: string[] = []): Response {
  const h = noStore()
  h.set("location", location)
  for (const c of cookies) h.append("set-cookie", c)
  return new Response(null, { status: 302, headers: h })
}

function json(status: number, body: unknown, cookies: string[] = []): Response {
  const h = noStore()
  h.set("content-type", "application/json")
  for (const c of cookies) h.append("set-cookie", c)
  return new Response(JSON.stringify(body), { status, headers: h })
}

async function config(env: Env): Promise<Cfg | null> {
  const { KC_ISSUER, KC_CLIENT_ID, KC_CLIENT_SECRET, SESSION_KEY } = env
  if (!KC_ISSUER || !KC_CLIENT_ID || !KC_CLIENT_SECRET || !SESSION_KEY) return null
  const raw = Uint8Array.from(atob(SESSION_KEY), (c) => c.charCodeAt(0))
  if (raw.length !== 32) return null
  const key = await crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"])
  return { issuer: KC_ISSUER.replace(/\/+$/, ""), clientId: KC_CLIENT_ID, clientSecret: KC_CLIENT_SECRET, key }
}

async function tokenCall(cfg: Cfg, form: Record<string, string>): Promise<Response> {
  const basic = btoa(`${encodeURIComponent(cfg.clientId)}:${encodeURIComponent(cfg.clientSecret)}`)
  return fetch(`${cfg.issuer}/protocol/openid-connect/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", authorization: `Basic ${basic}` },
    body: new URLSearchParams(form),
  })
}

/** Payload of a JWT received directly from the token endpoint over TLS
 *  (OIDC Core 3.1.3.7: TLS server validation stands in for the signature). */
function jwtPayload(token: string): Record<string, unknown> | null {
  try { return JSON.parse(dec.decode(fromB64url(token.split(".")[1] ?? ""))) } catch { return null }
}

// ── handlers ────────────────────────────────────────────────────

async function login(req: Request, cfg: Cfg): Promise<Response> {
  const url = new URL(req.url)
  const tx = { s: random(32), v: random(32), n: random(32), r: safeReturn(url.searchParams.get("return")), t: Date.now() }
  const q = new URLSearchParams({
    client_id: cfg.clientId,
    response_type: "code",
    scope: "openid",
    redirect_uri: `${url.origin}/sso/callback`,
    state: tx.s,
    nonce: tx.n,
    code_challenge: await pkceChallenge(tx.v),
    code_challenge_method: "S256",
  })
  // Lax: the callback is a top-level navigation coming back from Keycloak.
  const txCookie = cookie(TX_COOKIE, await seal(cfg.key, TX_COOKIE, JSON.stringify(tx)), TX_MAX_AGE_S, "Lax")
  return redirect(`${cfg.issuer}/protocol/openid-connect/auth?${q}`, [txCookie])
}

async function callback(req: Request, cfg: Cfg): Promise<Response> {
  const url = new URL(req.url)
  const fail = (code: string) => redirect(`/?signin_error=${code}`, [clear(TX_COOKIE, "Lax")])

  if (url.searchParams.get("error")) return fail("signin_cancelled")
  const sealed = readCookie(req, TX_COOKIE)
  const raw = sealed ? await open(cfg.key, TX_COOKIE, sealed) : null
  if (!raw) return fail("signin_expired")
  const tx = JSON.parse(raw) as { s: string; v: string; n: string; r: string; t: number }
  const state = url.searchParams.get("state") ?? ""
  const code = url.searchParams.get("code") ?? ""
  if (Date.now() - tx.t > TX_MAX_AGE_S * 1000 || !code || !sameString(state, tx.s)) return fail("signin_expired")

  let res: Response
  try {
    res = await tokenCall(cfg, {
      grant_type: "authorization_code", code,
      redirect_uri: `${url.origin}/sso/callback`, code_verifier: tx.v,
    })
  } catch { return fail("signin_unavailable") }
  if (!res.ok) return fail("signin_failed")
  const t = await res.json() as { refresh_token?: string; refresh_expires_in?: number; id_token?: string }
  const id = t.id_token ? jwtPayload(t.id_token) : null
  const aud = id?.aud
  const audOk = Array.isArray(aud) ? aud.includes(cfg.clientId) : aud === cfg.clientId
  if (!t.refresh_token || !id || id.iss !== cfg.issuer || !audOk || id.nonce !== tx.n) return fail("signin_failed")
  // Staff sign in with a passkey (realm flow "staff browser"); refuse anything else.
  if (!Array.isArray(id.amr) || !id.amr.includes("hwk")) return fail("passkey_required")

  const maxAge = Math.max(60, Math.floor(t.refresh_expires_in ?? 1800))
  return redirect(safeReturn(tx.r), [
    clear(TX_COOKIE, "Lax"),
    cookie(RT_COOKIE, await seal(cfg.key, RT_COOKIE, t.refresh_token), maxAge, "Strict"),
  ])
}

/** POST from our own pages only: the browser's Origin must be this site and
 *  the custom header must be present (a cross-site form cannot set it). */
function sameSitePost(req: Request): boolean {
  const origin = req.headers.get("origin")
  return req.method === "POST" && origin === new URL(req.url).origin && req.headers.get(CSRF_HEADER) === "1"
}

async function refresh(req: Request, cfg: Cfg): Promise<Response> {
  if (!sameSitePost(req)) return json(403, { error: "forbidden" })
  const sealed = readCookie(req, RT_COOKIE)
  const rt = sealed ? await open(cfg.key, RT_COOKIE, sealed) : null
  if (!rt) return json(401, { error: "no_session" }, sealed ? [clear(RT_COOKIE, "Strict")] : [])

  let res: Response
  try { res = await tokenCall(cfg, { grant_type: "refresh_token", refresh_token: rt }) }
  catch { return json(502, { error: "unavailable" }) }
  if (!res.ok) {
    // 400 invalid_grant: session ended, expired or the token was reused.
    if (res.status === 400 || res.status === 401) return json(401, { error: "no_session" }, [clear(RT_COOKIE, "Strict")])
    return json(502, { error: "unavailable" })
  }
  const t = await res.json() as { access_token: string; expires_in: number; refresh_token?: string; refresh_expires_in?: number }
  const cookies = t.refresh_token
    ? [cookie(RT_COOKIE, await seal(cfg.key, RT_COOKIE, t.refresh_token), Math.max(60, Math.floor(t.refresh_expires_in ?? 1800)), "Strict")]
    : []
  return json(200, { access_token: t.access_token, expires_in: t.expires_in, token_type: "Bearer" }, cookies)
}

async function logout(req: Request, cfg: Cfg): Promise<Response> {
  if (!sameSitePost(req)) return json(403, { error: "forbidden" })
  const sealed = readCookie(req, RT_COOKIE)
  const rt = sealed ? await open(cfg.key, RT_COOKIE, sealed) : null
  if (rt) {
    // Ends the Keycloak session server-side (its SSO cookie stops working too).
    const basic = btoa(`${encodeURIComponent(cfg.clientId)}:${encodeURIComponent(cfg.clientSecret)}`)
    await fetch(`${cfg.issuer}/protocol/openid-connect/logout`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", authorization: `Basic ${basic}` },
      body: new URLSearchParams({ refresh_token: rt }),
    }).catch(() => undefined)
  }
  const h = noStore()
  h.append("set-cookie", clear(RT_COOKIE, "Strict"))
  return new Response(null, { status: 204, headers: h })
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const { pathname } = new URL(req.url)
    if (!pathname.startsWith("/sso/")) return env.ASSETS.fetch(req)

    const cfg = await config(env)
    if (!cfg) return json(404, { error: "not_enabled" })
    if (pathname === "/sso/login" && req.method === "GET") return login(req, cfg)
    if (pathname === "/sso/callback" && req.method === "GET") return callback(req, cfg)
    if (pathname === "/sso/refresh") return refresh(req, cfg)
    if (pathname === "/sso/logout") return logout(req, cfg)
    return json(404, { error: "not_found" })
  },
}
