/**
 * Product catalogue (app site only). Served by the /api/kyc function file as
 * /api/kyc?module=products.
 *
 *   GET  ?module=products&country=KE -> { actor, can, published_version, products, quiz, requests, history }
 *   POST ?module=products (every answer is the fresh view, as GET; `country` in the body, Mauritius when there is none)
 *     { op: "save",    code, doc, version, reason }   applies now (refused if it needs approval)
 *     { op: "request", code, doc, version, reason }   switching on / wider limits: a second admin approves
 *     { op: "delete",  code, version, reason }
 *     { op: "reorder", codes, reason }
 *     { op: "quiz",    doc, version, reason }
 *     { op: "approve" | "reject" | "withdraw", id, version, note? }
 *
 * The admin DB checks everything (every field of every product and question, the
 * quiz, catalog.change / catalog.approve, never your own request, 72 h expiry,
 * stale if the product changed). A change reaches the borrower app through the
 * outbox right after it commits.
 */
import { requireStaffIdentity, AuthError, type Staff } from "./access.js";
import { withAdmin, requestMeta, dbError, type Q, type Meta } from "./admin-db.js";
import { kickDispatch } from "./kick.js";
import { MIN_REASON } from "./checks.js";
import { isUuid } from "./offers.js";
import type { Req, Res } from "./http.js";

export type Deps = {
  requireStaff: (h: Req["headers"]) => Promise<Staff>;
  withAdmin: <T>(s: Staff, m: Meta, fn: (q: Q) => Promise<T>) => Promise<T>;
  kick: () => Promise<void>;
};
export const live = (): Deps => ({ requireStaff: (h) => requireStaffIdentity(h), withAdmin, kick: kickDispatch });

const CODE = /^[a-z][a-z0-9_-]{1,39}$/;
const MAX_DOC = 64_000;
const HOME = "MU";
/** The country asked for, or null when it isn't one. */
const countryOf = (v: unknown) => (v === undefined || v === "" ? HOME : typeof v === "string" && /^[A-Z]{2}$/.test(v) ? v : null);
const view = async (q: Q) => (await q("select api.catalog_view() as v")).rows[0]?.v ?? null;
const isDoc = (d: unknown) => !!d && typeof d === "object" && !Array.isArray(d) && JSON.stringify(d).length <= MAX_DOC;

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
      /** Everything below works in one country's catalogue (row security in the admin DB, 0031_countries). */
      const run = (country: string, fn: (q: Q) => Promise<unknown>) => deps.withAdmin(staff, meta, async (q) => {
        if (country !== HOME) await q("select api.catalog_in($1)", [country]);
        return fn(q);
      });
      if (req.method === "GET") {
        const raw = req.query?.country, country = countryOf(Array.isArray(raw) ? raw[0] : raw);
        return country ? res.status(200).json(await run(country, view)) : res.status(400).json({ error: "Unknown country" });
      }
      if (req.method !== "POST") {
        res.setHeader("Allow", "GET, POST");
        return res.status(405).json({ error: "Method not allowed" });
      }

      const b = (typeof req.body === "string" ? JSON.parse(req.body) : req.body) as Record<string, unknown> | undefined;
      const op = String(b?.op ?? "");
      const country = countryOf(b?.country);
      if (!country) return res.status(400).json({ error: "Unknown country" });
      const reason = typeof b?.reason === "string" ? b.reason.trim() : "";
      const note = typeof b?.note === "string" ? b.note.trim() : "";
      const version = Number(b?.version);

      if (op === "approve" || op === "reject" || op === "withdraw") {
        if (!isUuid(b?.id)) return res.status(400).json({ error: "Unknown request" });
        if (!Number.isInteger(version) || version < 1) return res.status(400).json({ error: "version is required" });
        if (op === "reject" && note.length < MIN_REASON) return res.status(400).json({ error: `Give a reason of at least ${MIN_REASON} characters` });
        if (note.length > 2000) return res.status(400).json({ error: "Note is too long" });
        const v = await run(country, async (q) => {
          if (op === "approve") await q("select api.catalog_change_approve($1, $2, $3)", [b!.id, version, note || null]);
          if (op === "reject") await q("select api.catalog_change_reject($1, $2, $3)", [b!.id, version, note]);
          if (op === "withdraw") await q("select api.catalog_change_withdraw($1, $2)", [b!.id, version]);
          return view(q);
        });
        if (op === "approve") await deps.kick();
        return res.status(200).json(v);
      }

      if (reason.length < MIN_REASON) return res.status(400).json({ error: `Give a reason of at least ${MIN_REASON} characters` });

      if (op === "reorder") {
        const codes = b?.codes;
        if (!Array.isArray(codes) || codes.length === 0 || codes.length > 60 || !codes.every((c) => typeof c === "string" && CODE.test(c)))
          return res.status(400).json({ error: "List every product once" });
        const v = await run(country, async (q) => {
          await q("select api.catalog_reorder($1::text[], $2)", [codes, reason]);
          return view(q);
        });
        await deps.kick();
        return res.status(200).json(v);
      }

      if (!Number.isInteger(version) || version < 0) return res.status(400).json({ error: "version is required" });

      if (op === "quiz") {
        if (!isDoc(b?.doc)) return res.status(400).json({ error: "That quiz is not allowed" });
        const v = await run(country, async (q) => {
          await q("select api.catalog_save_quiz($1::jsonb, $2, $3)", [JSON.stringify(b!.doc), version, reason]);
          return view(q);
        });
        await deps.kick();
        return res.status(200).json(v);
      }

      const code = b?.code;
      if (typeof code !== "string" || !CODE.test(code)) return res.status(400).json({ error: "Unknown product" });

      if (op === "delete") {
        const v = await run(country, async (q) => {
          await q("select api.catalog_delete_product($1, $2, $3)", [code, version, reason]);
          return view(q);
        });
        await deps.kick();
        return res.status(200).json(v);
      }

      if (op !== "save" && op !== "request") return res.status(400).json({ error: "Unknown operation" });
      if (!isDoc(b?.doc)) return res.status(400).json({ error: "That product is not allowed" });
      const doc = JSON.stringify(b!.doc);
      const v = await run(country, async (q) => {
        if (op === "save") await q("select api.catalog_save_product($1, $2::jsonb, $3, $4)", [code, doc, version, reason]);
        else await q("select api.catalog_change_request($1, $2::jsonb, $3, $4)", [code, doc, version, reason]);
        return view(q);
      });
      if (op === "save") await deps.kick();   // a request changes nothing until approved
      return res.status(200).json(v);
    } catch (e: any) {
      if (e instanceof SyntaxError) return res.status(400).json({ error: "Body must be JSON" });
      const m = dbError(e);
      if (m) return res.status(m.status).json({ error: m.error });
      console.error("catalog admin error", e?.code, e?.message);
      return res.status(500).json({ error: "The change could not be saved. Nothing was changed" });
    }
  };
}
