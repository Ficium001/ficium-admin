/**
 * The countries of the borrower app (app site only). Served by the /api/kyc function file as
 * /api/kyc?module=markets. The bank side has its own countries and rules (admin portal).
 *
 *   GET  -> { actor, can, countries, requests, history }
 *   POST (every answer is the fresh view, as GET)
 *     { op: "add",     country, currency, rules, like, reason }     closed, with a copy of `like`'s products
 *     { op: "save",    country, rules, version, reason }            while it is being set up
 *     { op: "request", country, rules, status, version, reason }    open, pause, or change one that is or was open
 *     { op: "approve" | "reject" | "withdraw", id, version, note? }
 *
 * The admin DB checks every rule, who may do what, and that a country has all it needs before it opens (0038_countries).
 */
import { AuthError, type Staff } from "./access.js";
import { requestMeta, dbError, type Q } from "./admin-db.js";
import type { Deps } from "./catalog.js";
import { MIN_REASON } from "./checks.js";
import { isUuid } from "./offers.js";
import type { Req, Res } from "./http.js";

const COUNTRY = /^[A-Z]{2}$/, CURRENCY = /^[A-Z]{3}$/;
const view = async (q: Q) => (await q("select api.market_view() as v")).rows[0]?.v ?? null;
const isRules = (d: unknown) => !!d && typeof d === "object" && !Array.isArray(d) && JSON.stringify(d).length <= 4_000;

/** What to run for one change, or why not. */
function change(b: Record<string, unknown>): { sql: string; params: unknown[]; sends: boolean } | string {
  const op = b.op, version = Number(b.version);
  const text = (k: string) => (typeof b[k] === "string" ? (b[k] as string).trim() : "");
  const versioned = Number.isInteger(version) && version >= 1;
  if (op === "approve" || op === "reject" || op === "withdraw") {
    const note = text("note");
    if (!isUuid(b.id)) return "Unknown request";
    if (!versioned) return "version is required";
    if (op === "reject" && note.length < MIN_REASON) return `Give a reason of at least ${MIN_REASON} characters`;
    if (note.length > 2000) return "Note is too long";
    return { sql: "select api.market_decide($1, $2, $3, $4)", params: [b.id, version, op, note || null], sends: op === "approve" };
  }
  const country = text("country"), reason = text("reason"), rules = JSON.stringify(b.rules);
  if (op !== "add" && op !== "save" && op !== "request") return "Unknown operation";
  if (!COUNTRY.test(country)) return "Unknown country";
  if (!isRules(b.rules)) return "Those rules are not allowed";
  if (reason.length < MIN_REASON) return `Give a reason of at least ${MIN_REASON} characters`;
  if (op === "add") {
    const currency = text("currency"), like = text("like");
    if (!CURRENCY.test(currency)) return "The currency is three letters, such as KES";
    if (!COUNTRY.test(like)) return "Choose the country whose products to start from";
    return { sql: "select api.market_add($1, $2, $3::jsonb, $4, $5)", params: [country, currency, rules, like, reason], sends: true };
  }
  if (!versioned) return "version is required";
  if (op === "save") return { sql: "select api.market_save($1, $2::jsonb, $3, $4)", params: [country, rules, version, reason], sends: true };
  if (b.status !== "live" && b.status !== "paused") return "A country can be opened or paused";
  return { sql: "select api.market_request($1, $2::jsonb, $3, $4, $5)", params: [country, rules, b.status, version, reason], sends: false };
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
      if (req.method === "GET") return res.status(200).json(await deps.withAdmin(staff, meta, view));
      if (req.method !== "POST") {
        res.setHeader("Allow", "GET, POST");
        return res.status(405).json({ error: "Method not allowed" });
      }
      const b = (typeof req.body === "string" ? JSON.parse(req.body) : req.body) as Record<string, unknown> | undefined;
      const c = change(b ?? {});
      if (typeof c === "string") return res.status(400).json({ error: c });
      const v = await deps.withAdmin(staff, meta, async (q) => { await q(c.sql, c.params); return view(q); });
      if (c.sends) await deps.kick();   // a request changes nothing until approved
      return res.status(200).json(v);
    } catch (e: any) {
      if (e instanceof SyntaxError) return res.status(400).json({ error: "Body must be JSON" });
      const m = dbError(e);
      if (m) return res.status(m.status).json({ error: m.error });
      console.error("markets admin error", e?.code, e?.message);
      return res.status(500).json({ error: "The change could not be saved. Nothing was changed" });
    }
  };
}
