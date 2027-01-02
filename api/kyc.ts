/**
 * GET  /api/kyc -> { actor, can, settings, versions, requests, history }
 * POST /api/kyc (every answer is the fresh view, as GET)
 *   { key, value: true,  version, reason }   turn a check ON: immediate
 *   { key, value: false, version, reason }   ask to turn it OFF (four-eyes)
 *   { action: "approve",  id, version, note? }  a DIFFERENT admin approves; it applies now
 *   { action: "reject",   id, version, note }
 *   { action: "withdraw", id, version }         only the person who asked
 * The admin DB enforces all of it (kyc.change / kyc.approve, never your own
 * request, 72 h expiry, stale if the check changed). A change is pushed to the
 * App DB right after it commits (and retried hourly).
 *
 * This file also serves /api/kyc?module=products (product catalogue, _lib/catalog.ts),
 * /api/kyc?module=releases (mobile app releases, _lib/releases.ts),
 * /api/kyc?module=marketplace (marketplace monitor, _lib/marketplace.ts),
 * /api/kyc?module=faqs (common questions, _lib/faqs.ts), /api/kyc?module=markets (countries, _lib/markets.ts) and
 * /api/kyc?module=settings (app settings, _lib/settings.ts). The handlers share nothing but the file.
 */
import { requireStaffIdentity, AuthError, type Staff } from "./_lib/access.js";
import { withAdmin, requestMeta, dbError, type Q, type Meta } from "./_lib/admin-db.js";
import { kickDispatch } from "./_lib/kick.js";
import { RULES, MIN_REASON } from "./_lib/checks.js";
import { isUuid } from "./_lib/offers.js";
import { onlyOn } from "./_lib/site.js";
import { makeHandler as makeReleasesHandler, live as liveReleases } from "./_lib/releases.js";
import { makeHandler as makeMarketplaceHandler, live as liveMarketplace } from "./_lib/marketplace.js";
import { makeHandler as makeSettingsHandler, live as liveSettings } from "./_lib/settings.js";
import { makeHandler as makeFaqsHandler, live as liveFaqs } from "./_lib/faqs.js";
import { makeHandler as makeCatalogHandler, live as liveCatalog } from "./_lib/catalog.js";
import { makeHandler as makeMarketsHandler } from "./_lib/markets.js";
import type { Req, Res } from "./_lib/http.js";


export type Deps = {
  requireStaff: (h: Req["headers"]) => Promise<Staff>;
  withAdmin: <T>(s: Staff, m: Meta, fn: (q: Q) => Promise<T>) => Promise<T>;
  kick: () => Promise<void>;
};
const live: Deps = { requireStaff: (h) => requireStaffIdentity(h), withAdmin, kick: kickDispatch };
const KEYS = new Set<string>(RULES.map((c) => c.key));
const view = async (q: Q) => (await q("select api.kyc_view() as v")).rows[0]?.v ?? null;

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
        const version = Number(b?.version);
        if (!Number.isInteger(version) || version < 1) return res.status(400).json({ error: "version is required" });

        if (b?.action !== undefined) {
          const action = String(b.action), id = b.id;
          const note = typeof b.note === "string" ? b.note.trim() : "";
          if (!["approve", "reject", "withdraw"].includes(action)) return res.status(400).json({ error: "Unknown action" });
          if (!isUuid(id)) return res.status(400).json({ error: "Unknown request" });
          if (action === "reject" && note.length < MIN_REASON) return res.status(400).json({ error: `Give a reason of at least ${MIN_REASON} characters` });
          if (note.length > 2000) return res.status(400).json({ error: "Note is too long" });
          const v = await deps.withAdmin(staff, meta, async (q) => {
            if (action === "approve") await q("select api.kyc_disable_approve($1, $2, $3)", [id, version, note || null]);
            if (action === "reject") await q("select api.kyc_disable_reject($1, $2, $3)", [id, version, note]);
            if (action === "withdraw") await q("select api.kyc_disable_withdraw($1, $2)", [id, version]);
            return view(q);
          });
          if (action === "approve") await deps.kick();
          return res.status(200).json(v);
        }

        const key = b?.key, value = b?.value;
        const reason = typeof b?.reason === "string" ? b.reason.trim() : "";
        if (typeof key !== "string" || !KEYS.has(key)) return res.status(400).json({ error: "Unknown check" });
        if (typeof value !== "boolean") return res.status(400).json({ error: "value must be true or false" });
        if (reason.length < MIN_REASON) return res.status(400).json({ error: `Give a reason of at least ${MIN_REASON} characters` });

        const v = await deps.withAdmin(staff, meta, async (q) => {
          if (value) await q("select api.kyc_set_check($1, true, $2, $3)", [key, version, reason]);
          else await q("select api.kyc_disable_request($1, $2, $3)", [key, version, reason]);
          return view(q);
        });
        if (value) await deps.kick();  // a request changes nothing borrowers see until approved
        return res.status(200).json(v);
      }

      res.setHeader("Allow", "GET, POST");
      return res.status(405).json({ error: "Method not allowed" });
    } catch (e: any) {
      if (e instanceof SyntaxError) return res.status(400).json({ error: "Body must be JSON" });
      const m = dbError(e);
      if (m) return res.status(m.status).json({ error: m.error });
      console.error("kyc admin error", e?.code, e?.message);
      return res.status(500).json({ error: "The change could not be saved. Nothing was changed" });
    }
  };
}

/** One function file, seven modules: `?module=releases|marketplace|settings|products|faqs|markets`, anything else is KYC. */
export function route(
  kyc: (req: Req, res: Res) => unknown,
  releases: (req: Req, res: Res) => unknown,
  marketplace: (req: Req, res: Res) => unknown = kyc,
  settings: (req: Req, res: Res) => unknown = kyc,
  products: (req: Req, res: Res) => unknown = kyc,
  faqs: (req: Req, res: Res) => unknown = kyc,
  markets: (req: Req, res: Res) => unknown = kyc,
) {
  return (req: Req, res: Res) => {
    const raw = req.query?.module;
    const m = Array.isArray(raw) ? raw[0] : raw;
    return m === "releases" ? releases(req, res)
      : m === "marketplace" ? marketplace(req, res)
      : m === "settings" ? settings(req, res)
      : m === "products" ? products(req, res)
      : m === "faqs" ? faqs(req, res)
      : m === "markets" ? markets(req, res)
      : kyc(req, res);
  };
}

export default onlyOn("app", route(
  makeHandler(live),
  (req, res) => makeReleasesHandler(liveReleases())(req, res),
  (req, res) => makeMarketplaceHandler(liveMarketplace())(req as any, res),
  (req, res) => makeSettingsHandler(liveSettings())(req, res),
  (req, res) => makeCatalogHandler(liveCatalog())(req, res),
  (req, res) => makeFaqsHandler(liveFaqs())(req, res),
  (req, res) => makeMarketsHandler(liveCatalog())(req, res),
));
