/**
 * Offers: what Ficium posts on the Offers tab of the borrower app (app site only). Never a bank's advert.
 *
 *   GET  /api/offers          -> { actor, can, categories, products, posts, history }
 *   GET  /api/offers?use=1&days=0|7|30|90|365[&post=<id>]   -> { use: { posts: { "<id>": { viewed, opened, ... } }, days: [{ day, viewed, ... }] } }
 *     from the borrower app; 0: since each was first shown, without the days
 *   POST /api/offers (every answer is the fresh view, as GET)
 *     { op: "save", id?, version?, country, offer, ask }    changes the draft; with ask, a second admin approves what clients see
 *     { op: "approve" | "reject" | "withdraw", id, version, note? }
 *     { op: "stop",   id, version, reason }                 at once
 *     { op: "delete", id, version }                         only while clients don't see it
 *     { op: "category-save", code?, label } | { op: "category-order", codes } | { op: "category-delete", code }   at once
 *
 * The admin DB checks everything (offer.edit / offer.approve, never what you asked for or wrote, the product's limits).
 * What clients see changes on approve, stop and the categories, and reaches the borrower app through the outbox.
 */
import { requireStaffIdentity, AuthError, type Staff } from "./_lib/access.js";
import { withAdmin, requestMeta, dbError, type Q, type Meta } from "./_lib/admin-db.js";
import { appEndpoint } from "./_lib/app-endpoint.js";
import { MIN_REASON } from "./_lib/checks.js";
import { kickDispatch } from "./_lib/kick.js";
import { CATEGORY_LIMITS, isUuid, parseOffer } from "./_lib/offers.js";
import { sign } from "./_lib/portal-api.js";
import { onlyOn } from "./_lib/site.js";
import type { Req, Res } from "./_lib/http.js";

type Env = Record<string, string | undefined>;
/** From seen to a finished deal. people: the first time on a phone or browser. played: three seconds of the video. asked and after count requests. */
const COUNTS = ["viewed", "people", "opened", "saved", "shared", "played", "finished", "asked", "answered", "accepted", "done"] as const;
const EACH_DAY = ["viewed", "opened", "saved", "shared", "asked"] as const;
export type Counts = Record<(typeof COUNTS)[number], number>;
export type Day = { day: string } & Record<(typeof EACH_DAY)[number], number>;
export type Use = { posts: Record<string, Counts>; days: Day[] };
export type Reader = (days: number, post?: string) => Promise<Use>;
const PERIODS = [0, 7, 30, 90, 365];

const keep = <K extends string>(keys: readonly K[], from: Record<string, unknown> | null) => Object.fromEntries(keys.map((k) => [k, Number(from?.[k]) >= 0 ? Number(from![k]) : 0])) as Record<K, number>;

/** The signed read of the counts; null when this deployment has no channel to the borrower app. */
export function borrowerApp(env: Env = process.env, f: typeof fetch = fetch): Reader | null {
  const key = env.APP_ADMIN_SYNC_SIGNING_KEY?.trim();
  if (!env.APP_ADMIN_SYNC_URL?.trim() || !key) return null;
  return async (days, post) => {
    const raw = JSON.stringify({ action: "offers", days, post });
    const r = await f(appEndpoint("admin-app", env), { method: "POST", body: raw, signal: AbortSignal.timeout(10_000),
      headers: { "Content-Type": "application/json", "Ficium-Signature": sign(raw, key) } });
    if (!r.ok) throw new Error(`the borrower app answered ${r.status}`);
    const got = ((await r.json()) as { offers?: { posts?: Record<string, Record<string, unknown>>; days?: Record<string, unknown>[] | null } })?.offers;
    return {
      posts: Object.fromEntries(Object.entries(got?.posts ?? {}).filter(([id]) => isUuid(id)).map(([id, u]) => [id, keep(COUNTS, u)])),
      days: (got?.days ?? []).filter((d) => /^\d{4}-\d\d-\d\d$/.test(String(d?.day))).map((d) => ({ day: String(d.day), ...keep(EACH_DAY, d) })),
    };
  };
}

export type Deps = {
  requireStaff: (h: Req["headers"]) => Promise<Staff>;
  withAdmin: <T>(s: Staff, m: Meta, fn: (q: Q) => Promise<T>) => Promise<T>;
  kick: () => Promise<void>;
  counts: () => Reader | null;
};
const live: Deps = { requireStaff: (h) => requireStaffIdentity(h), withAdmin, kick: kickDispatch, counts: () => borrowerApp() };

const view = async (q: Q) => (await q("select api.offer_posts_view() as v")).rows[0]?.v ?? null;
const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const isCode = (v: unknown): v is string => typeof v === "string" && /^[a-z][a-z0-9_]{1,29}$/.test(v);

type Step = { sql: string; params: unknown[]; /** Clients see the difference. */ published?: true };

/** What the body asks for, or what is wrong with it. */
function step(b: Record<string, unknown>): Step | string {
  const op = b.op, version = Number(b.version), one = isUuid(b.id) && Number.isInteger(version) && version > 0;
  if (op === "category-save") {
    const label = text(b.label);
    if (label.length < CATEGORY_LIMITS[0] || label.length > CATEGORY_LIMITS[1]) return `The name of a category needs ${CATEGORY_LIMITS[0]} to ${CATEGORY_LIMITS[1]} characters`;
    if (b.code !== undefined && !isCode(b.code)) return "Unknown category";
    return { sql: "select api.offer_category_save($1, $2)", params: [b.code ?? null, label], published: true };
  }
  if (op === "category-order") return Array.isArray(b.codes) && b.codes.length > 0 && b.codes.length <= 30 && b.codes.every(isCode)
    ? { sql: "select api.offer_category_order($1::text[])", params: [b.codes], published: true } : "List every category once";
  if (op === "category-delete") return isCode(b.code) ? { sql: "select api.offer_category_delete($1)", params: [b.code], published: true } : "Unknown category";
  if (op === "save") {
    if (typeof b.country !== "string" || !/^[A-Z]{2}$/.test(b.country)) return "Unknown country";
    if (b.id !== undefined && !one) return "Unknown offer";
    const offer = parseOffer(b.offer);
    if (typeof offer === "string") return offer;
    return { sql: "select api.offer_post_save($1, $2, $3::jsonb, $4)", params: [b.id ?? null, b.id ? version : null, JSON.stringify({ ...offer, country: b.country }), b.ask === true] };
  }
  if (op !== "approve" && op !== "reject" && op !== "withdraw" && op !== "stop" && op !== "delete") return "Unknown operation";
  if (!one) return "Unknown offer";
  if (op === "delete") return { sql: "select api.offer_post_delete($1, $2)", params: [b.id, version] };
  const why = text(op === "stop" ? b.reason : b.note);
  if ((op === "stop" || op === "reject") && why.length < MIN_REASON) return `Give a reason of at least ${MIN_REASON} characters`;
  if (why.length > 2000) return "Note is too long";
  if (op === "stop") return { sql: "select api.offer_post_stop($1, $2, $3)", params: [b.id, version, why], published: true };
  return { sql: "select api.offer_post_decide($1, $2, $3, $4)", params: [b.id, version, op, why || null], ...(op === "approve" ? { published: true } : {}) };
}

export function makeHandler(deps: Deps) {
  return async function handler(req: Req, res: Res) {
    res.setHeader("Cache-Control", "no-store");
    let staff: Staff;
    try {
      staff = await deps.requireStaff(req.headers);
    } catch (e) {
      const status = e instanceof AuthError ? e.status : 401;
      return res.status(status).json({ error: e instanceof Error ? e.message : "Not signed in", code: e instanceof AuthError ? e.code : undefined });
    }
    const meta = requestMeta(req.headers);
    try {
      if (req.method === "GET") {
        const v = await deps.withAdmin(staff, meta, view);   // permission first, also for the counts
        if (!req.query?.use) return res.status(200).json(v);
        const days = Number(req.query.days ?? 0);
        if (!PERIODS.includes(days)) return res.status(400).json({ error: "Unknown period" });
        const post = req.query.post;
        if (post !== undefined && !isUuid(post)) return res.status(400).json({ error: "Unknown offer" });
        const read = deps.counts();
        if (!read) return res.status(503).json({ error: "The connection to the borrower app is not configured on this deployment" });
        try {
          return res.status(200).json({ use: await read(days, post) });
        } catch (e) {
          console.error("offer counts error", (e as Error)?.message);
          return res.status(502).json({ error: "The borrower app could not be reached" });
        }
      }
      if (req.method !== "POST") {
        res.setHeader("Allow", "GET, POST");
        return res.status(405).json({ error: "Method not allowed" });
      }
      const s = step(((typeof req.body === "string" ? JSON.parse(req.body) : req.body) ?? {}) as Record<string, unknown>);
      if (typeof s === "string") return res.status(400).json({ error: s });
      const v = await deps.withAdmin(staff, meta, async (q) => { await q(s.sql, s.params); return view(q); });
      if (s.published) await deps.kick();
      return res.status(200).json(v);
    } catch (e: any) {
      if (e instanceof SyntaxError) return res.status(400).json({ error: "Body must be JSON" });
      const m = dbError(e);
      if (m) return res.status(m.status).json({ error: m.error });
      console.error("offers admin error", e?.code, e?.message);
      return res.status(500).json({ error: "The change could not be saved. Nothing was changed" });
    }
  };
}

export default onlyOn("app", makeHandler(live));
