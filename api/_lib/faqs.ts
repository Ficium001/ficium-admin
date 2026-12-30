/**
 * Common questions (app site only): ready answers clients read next to Fixie. Served by the
 * /api/kyc function file as /api/kyc?module=faqs.
 *
 *   GET  ?module=faqs          -> { actor, can, faqs, history }
 *   GET  ?module=faqs&use=1    -> { use: { "<id>": { opened, asked } } }   last 30 days, from the borrower app
 *   POST ?module=faqs (every answer is the fresh view, as GET)
 *     { op: "save",  id?, version?, country, topic, question, answer }   changes the draft only
 *     { op: "ask",   ids }                       a second admin approves what clients read
 *     { op: "approve" | "reject" | "withdraw", id, version, note? }
 *     { op: "hide",  id, version, reason }       at once
 *     { op: "delete", id, version }              only while clients don't see it
 *     { op: "order", country, ids }              at once
 *
 * The admin DB checks everything (faq.change / faq.approve, never what you asked for or wrote).
 * What clients see changes on approve, hide and order, and reaches the borrower app through the outbox.
 */
import { requireStaffIdentity, AuthError, type Staff } from "./access.js";
import { appEndpoint } from "./app-endpoint.js";
import { withAdmin, requestMeta, dbError, type Q, type Meta } from "./admin-db.js";
import { MIN_REASON } from "./checks.js";
import { FAQ_LIMITS } from "./faq-limits.js";
import { kickDispatch } from "./kick.js";
import { isUuid } from "./offers.js";
import { sign } from "./portal-api.js";
import type { Req, Res } from "./http.js";

type Env = Record<string, string | undefined>;
export type Use = Record<string, { opened: number; asked: number }>;
export type Reader = () => Promise<Use>;

/** The signed read of the counts; null when this deployment has no channel to the borrower app. */
export function borrowerApp(env: Env = process.env, f: typeof fetch = fetch): Reader | null {
  const key = env.APP_ADMIN_SYNC_SIGNING_KEY?.trim();
  if (!env.APP_ADMIN_SYNC_URL?.trim() || !key) return null;
  return async () => {
    const raw = JSON.stringify({ action: "faqs" });
    const r = await f(appEndpoint("admin-app", env), { method: "POST", body: raw, signal: AbortSignal.timeout(10_000),
      headers: { "Content-Type": "application/json", "Ficium-Signature": sign(raw, key) } });
    if (!r.ok) throw new Error(`the borrower app answered ${r.status}`);
    const faqs = ((await r.json()) as { faqs?: Record<string, { opened?: unknown; asked?: unknown }> })?.faqs ?? {};
    const n = (v: unknown) => (Number(v) >= 0 ? Number(v) : 0);
    return Object.fromEntries(Object.entries(faqs).filter(([id]) => isUuid(id)).map(([id, u]) => [id, { opened: n(u?.opened), asked: n(u?.asked) }]));
  };
}

export type Deps = {
  requireStaff: (h: Req["headers"]) => Promise<Staff>;
  withAdmin: <T>(s: Staff, m: Meta, fn: (q: Q) => Promise<T>) => Promise<T>;
  kick: () => Promise<void>;
  use: Reader | null;
};
export const live = (): Deps => ({ requireStaff: (h) => requireStaffIdentity(h), withAdmin, kick: kickDispatch, use: borrowerApp() });

const view = async (q: Q) => (await q("select api.faq_view() as v")).rows[0]?.v ?? null;
const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const isCountry = (v: unknown): v is string => typeof v === "string" && /^[A-Z]{2}$/.test(v);
const isIds = (v: unknown): v is string[] => Array.isArray(v) && v.length > 0 && v.length <= 100 && v.every(isUuid);

type Step = { sql: string; params: unknown[]; /** Clients see the difference. */ published?: true };

/** What the body asks for, or what is wrong with it. */
function step(b: Record<string, unknown>): Step | string {
  const op = b.op, version = Number(b.version), one = isUuid(b.id) && Number.isInteger(version) && version > 0;
  if (op === "save") {
    if (!isCountry(b.country)) return "Unknown country";
    for (const [k, [min, max]] of Object.entries(FAQ_LIMITS)) {
      const l = text(b[k]).length;
      if (l < min || l > max) return `The ${k} needs ${min} to ${max} characters`;
    }
    if (b.id !== undefined && !one) return "Unknown question";
    return { sql: "select api.faq_save($1, $2, $3, $4, $5, $6)", params: [b.id ?? null, b.id ? version : null, b.country, text(b.topic), text(b.question), text(b.answer)] };
  }
  if (op === "ask") return isIds(b.ids) ? { sql: "select api.faq_ask($1::uuid[])", params: [b.ids] } : "Choose at least one question";
  if (op === "order") return isCountry(b.country) && isIds(b.ids) ? { sql: "select api.faq_order($1, $2::uuid[])", params: [b.country, b.ids], published: true } : "List every question once";
  if (op !== "approve" && op !== "reject" && op !== "withdraw" && op !== "hide" && op !== "delete") return "Unknown operation";
  if (!one) return "Unknown question";
  if (op === "delete") return { sql: "select api.faq_delete($1, $2)", params: [b.id, version] };
  const why = text(op === "hide" ? b.reason : b.note);
  if ((op === "hide" || op === "reject") && why.length < MIN_REASON) return `Give a reason of at least ${MIN_REASON} characters`;
  if (why.length > 2000) return "Note is too long";
  if (op === "hide") return { sql: "select api.faq_hide($1, $2, $3)", params: [b.id, version, why], published: true };
  return { sql: "select api.faq_decide($1, $2, $3, $4)", params: [b.id, version, op, why || null], ...(op === "approve" ? { published: true } : {}) };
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
        if (!deps.use) return res.status(503).json({ error: "The connection to the borrower app is not configured on this deployment" });
        try {
          return res.status(200).json({ use: await deps.use() });
        } catch (e) {
          console.error("faq counts error", (e as Error)?.message);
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
      console.error("faq admin error", e?.code, e?.message);
      return res.status(500).json({ error: "The change could not be saved. Nothing was changed" });
    }
  };
}
