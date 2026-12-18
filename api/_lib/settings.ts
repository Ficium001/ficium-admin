/**
 * App settings (app site only). Served by the /api/kyc function file as
 * /api/kyc?module=settings: the Vercel plan allows 12 function files and this site has 12.
 *
 *   GET  ?module=settings -> { actor, can, settings, requests, history }
 *   POST ?module=settings (every answer is the fresh view, as GET)
 *     { op: "set",     key, value, version, reason }   safer or neutral: applies now
 *     { op: "request", key, value, version, reason }   less safe: a second admin approves
 *     { op: "approve" | "reject" | "withdraw", id, version, note? }
 *
 * The admin DB enforces everything (types, bounds, which way is safer,
 * config.change / config.approve, never your own request, 72 h expiry, stale if
 * the setting changed). A change reaches the borrower app through the outbox
 * right after it commits, and the app picks it up within a minute.
 */
import { requireStaffIdentity, AuthError, type Staff } from "./access.js";
import { withAdmin, requestMeta, kickDispatch, dbError, type Q, type Meta } from "./admin-db.js";
import { MIN_REASON } from "./checks.js";
import { isUuid } from "./offers.js";
import type { Req, Res } from "./http.js";

export type Deps = {
  requireStaff: (h: Req["headers"]) => Promise<Staff>;
  withAdmin: <T>(s: Staff, m: Meta, fn: (q: Q) => Promise<T>) => Promise<T>;
  kick: () => Promise<void>;
};
export const live = (): Deps => ({ requireStaff: (h) => requireStaffIdentity(h), withAdmin, kick: kickDispatch });

const KEY = /^[a-z_]+(\.[a-z_]+)+$/;
const view = async (q: Q) => (await q("select api.settings_view() as v")).rows[0]?.v ?? null;

/** A value of the right JSON kind; the admin DB checks type and bounds against the setting. */
function validValue(v: unknown): boolean {
  if (typeof v === "boolean") return true;
  if (typeof v === "number") return Number.isFinite(v);
  if (typeof v === "string") return v.length <= 500;
  return Array.isArray(v) && v.length <= 300 && v.every((x) => typeof x === "string" && x.length <= 80);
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

      if (req.method === "POST") {
        const b = (typeof req.body === "string" ? JSON.parse(req.body) : req.body) as Record<string, unknown> | undefined;
        const op = String(b?.op ?? "");
        const version = Number(b?.version);
        if (!Number.isInteger(version) || version < 1) return res.status(400).json({ error: "version is required" });

        if (op === "approve" || op === "reject" || op === "withdraw") {
          const id = b?.id;
          const note = typeof b?.note === "string" ? b.note.trim() : "";
          if (!isUuid(id)) return res.status(400).json({ error: "Unknown request" });
          if (op === "reject" && note.length < MIN_REASON) return res.status(400).json({ error: `Give a reason of at least ${MIN_REASON} characters` });
          if (note.length > 2000) return res.status(400).json({ error: "Note is too long" });
          const v = await deps.withAdmin(staff, meta, async (q) => {
            if (op === "approve") await q("select api.config_change_approve($1, $2, $3)", [id, version, note || null]);
            if (op === "reject") await q("select api.config_change_reject($1, $2, $3)", [id, version, note]);
            if (op === "withdraw") await q("select api.config_change_withdraw($1, $2)", [id, version]);
            return view(q);
          });
          if (op === "approve") await deps.kick();
          return res.status(200).json(v);
        }

        if (op !== "set" && op !== "request") return res.status(400).json({ error: "Unknown operation" });
        const key = b?.key;
        const reason = typeof b?.reason === "string" ? b.reason.trim() : "";
        if (typeof key !== "string" || !KEY.test(key)) return res.status(400).json({ error: "Unknown setting" });
        if (!validValue(b?.value)) return res.status(400).json({ error: "That value is not allowed" });
        if (reason.length < MIN_REASON) return res.status(400).json({ error: `Give a reason of at least ${MIN_REASON} characters` });

        const value = JSON.stringify(b!.value);
        const v = await deps.withAdmin(staff, meta, async (q) => {
          if (op === "set") await q("select api.config_set($1, $2::jsonb, $3, $4)", [key, value, version, reason]);
          else await q("select api.config_change_request($1, $2::jsonb, $3, $4)", [key, value, version, reason]);
          return view(q);
        });
        if (op === "set") await deps.kick();   // a request changes nothing until approved
        return res.status(200).json(v);
      }

      res.setHeader("Allow", "GET, POST");
      return res.status(405).json({ error: "Method not allowed" });
    } catch (e: any) {
      if (e instanceof SyntaxError) return res.status(400).json({ error: "Body must be JSON" });
      const m = dbError(e);
      if (m) return res.status(m.status).json({ error: m.error });
      console.error("settings admin error", e?.code, e?.message);
      return res.status(500).json({ error: "The change could not be saved. Nothing was changed" });
    }
  };
}
