/**
 * Portal admin site only. Banks: approval, suspension and module entitlements.
 *
 * GET  /api/institutions                     -> { institutions, catalog, requests, anonymous_bids }
 *                                               (anonymous_bids: the switch for every bank, portal-api
 *                                               db/113; null while portal-api does not have it)
 * GET  /api/institutions?view=groups         -> { groups }  (read-only role templates)
 * GET  /api/institutions?view=controls&institution_id=…  -> { controls }  (one bank's four-eyes
 *                                               switches and who locked each, portal-api db/109)
 * GET  /api/institutions?view=products&institution_id=…  -> { products }  (every product, and
 *                                               whether this bank may bid on it)
 * GET  /api/institutions?view=countries      -> { countries, requests }  (yearly-cost wording per
 *                                               country, portal-api db/111)
 * POST /api/institutions { action, ... }
 *   request   { op, institution_id, institution_name, reason, module_code?, status?, plan_tier?, valid_to?,
 *               email?, full_name?, bid_disclosure?, category? }   (email + full_name for institution.invite_admin;
 *               bid_disclosure "named" | "anonymous" for institution.set_bid_disclosure;
 *               answer_days 1-30 for institution.set_answer_days;
 *               category, e.g. "bid.submit", for four_eyes.lock / four_eyes.unlock)
 *   request   { op: "institution.set_anonymous_bids", allowed, reason }   every bank, no institution_id
 *             or { op: "institution.set_products", institution_id, institution_name, enable, disable, reason }
 *             or { op: "market.set", country, any of _lib/market-fields.ts, reviewed_by (to open it), reason }
 *             or { op: "holidays.set", country, year, days: { "2027-03-12": "National Day" }, reason }
 *   approve   { id, version, note? }   four-eyes: never the person who asked
 *   reject    { id, version, note }
 *   withdraw  { id, version }
 *
 * Every change is four-eyes, held in the admin DB (governance.change_request)
 * and applied through portal-api only (signed + the approver's MFA token). The
 * admin-DB transaction spans the portal call: refused or unreachable portal =
 * rollback, nothing recorded as done. Commands are idempotent by command_id.
 * institution.invite_admin (an admin for a bank with fewer than two; user changes are four-eyes): after it
 * commits, portal-api emails that admin a Keycloak set-password link.
 */
import { requireStaffIdentity, AuthError, type Staff } from "./_lib/access.js";
import { withAdmin, requestMeta, dbError, type Q, type Meta } from "./_lib/admin-db.js";
import { portalApi, bearer } from "./_lib/portal-api.js";
import { PortalApiError, type PortalCall } from "./_lib/portal-call.js";
import { invitesSentByPortal } from "./_lib/institution-invite.js";
import { onlyOn } from "./_lib/site.js";
import { describeChange, snapshot, ChangeError } from "./_lib/change.js";
import { MARKET_KEYS, marketProblem, type MarketKey, type MarketValue } from "./_lib/market-fields.js";
import type { Req, Res } from "./_lib/http.js";


export type Deps = {
  requireStaff: (h: Req["headers"]) => Promise<Staff>;
  withAdmin: <T>(s: Staff, m: Meta, fn: (q: Q) => Promise<T>) => Promise<T>;
  portal: PortalCall;
};
const live: Deps = {
  requireStaff: (h) => requireStaffIdentity(h), withAdmin, portal: portalApi(),
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MODULE = /^[A-Z][A-Z0-9_]{1,39}$/;
const OPS = new Set(["institution.approve", "institution.suspend", "entitlement.set", "institution.invite_admin",
  "institution.set_bid_disclosure", "institution.set_answer_days", "institution.move_to_own_realm", "institution.set_products", "four_eyes.lock", "four_eyes.unlock"]);
const PRODUCT = /^[a-z][a-z0-9_]{1,59}$/;
const CONTROL = /^[a-z_]+\.[a-z_]+$/;
const DISCLOSURES = new Set(["named", "anonymous"]);
// A bank's sign-in address part (ADR 0009); portal-api checks it again, with its reserved words.
const SLUG = /^[a-z][a-z0-9-]{1,28}[a-z0-9]$/;
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const STATUSES = new Set(["active", "trial", "suspended", "expired"]);
const TIERS = new Set(["trial", "standard", "professional", "enterprise"]);
const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

class Bad extends Error {}
const need = (ok: boolean, msg: string) => { if (!ok) throw new Bad(msg); };
const version = (v: unknown) => { const n = Number(v); need(Number.isInteger(n) && n >= 1, "version is required"); return n; };

/** The rules of one country: only what changes. No bank is involved, so it has its own shape. */
function buildMarket(b: Record<string, unknown>) {
  const country = str(b.country), reason = str(b.reason), reviewer = str(b.reviewed_by);
  need(/^[A-Z]{2}$/.test(country), "country is missing or not valid");
  const rules: Partial<Record<MarketKey, MarketValue>> = {};
  for (const k of MARKET_KEYS) {
    if (b[k] === undefined) continue;
    const v = typeof b[k] === "string" ? str(b[k]) : b[k], wrong = marketProblem(k, v);
    if (wrong) throw new Bad(wrong);
    rules[k] = v as MarketValue;
  }
  need(Object.keys(rules).length > 0, "Nothing would change");
  const opens = rules.status === "live";
  need(!opens || (reviewer.length >= 3 && reviewer.length <= 120 && !/\p{Cc}/u.test(reviewer)), "To open a country, say who reviewed its rules");
  need(reason.length >= 10, "Give a reason of at least 10 characters");
  return { op: "market.set", key: `market:${country}`, label: country, reason,
    args: { country, ...rules, ...(opens && { reviewed_by: reviewer }), reason } };
}

/** The public holidays of one country and year: every date with its name, whole. */
function buildHolidays(b: Record<string, unknown>) {
  const country = str(b.country), year = Number(b.year), reason = str(b.reason);
  need(/^[A-Z]{2}$/.test(country), "country is missing or not valid");
  need(Number.isInteger(year) && year >= 2020 && year <= 2100, "year is missing or not valid");
  need(typeof b.days === "object" && b.days !== null && !Array.isArray(b.days), "days are missing");
  const given = Object.entries(b.days as Record<string, unknown>).map(([d, n]) => [d, str(n)] as const).sort(([x], [y]) => x.localeCompare(y));
  need(given.length >= 3 && given.length <= 40, "A year has 3 to 40 public holidays");
  for (const [d, n] of given) {
    const at = new Date(`${d}T00:00:00Z`);
    need(/^\d{4}-\d\d-\d\d$/.test(d) && !Number.isNaN(at.getTime()) && at.toISOString().slice(0, 10) === d && d.startsWith(`${year}-`), `${d} is not a date in ${year}`);
    need(n.length >= 1 && n.length <= 100 && !/\p{Cc}/u.test(n), `Give ${d} a name of up to 100 characters`);
  }
  need(reason.length >= 10, "Give a reason of at least 10 characters");
  return { op: "holidays.set", key: `holidays:${country}:${year}`, label: `${country} ${year}`, reason, args: { country, year, days: Object.fromEntries(given), reason } };
}

/** Product codes, in a fixed order so the same choice always makes the same request. */
function codes(v: unknown): string[] {
  need(v === undefined || (Array.isArray(v) && v.length <= 100 && v.every((c) => typeof c === "string" && PRODUCT.test(c))), "A product code is not valid");
  return [...new Set((v ?? []) as string[])].sort();
}

/** Builds the exact args portal-api will receive; validated here AND by portal-api. */
export function buildRequest(b: Record<string, unknown>) {
  if (b.op === "institution.set_anonymous_bids") {
    const reason = str(b.reason);
    need(typeof b.allowed === "boolean", "allowed must be true or false");
    need(reason.length >= 10, "Give a reason of at least 10 characters");
    return { op: "institution.set_anonymous_bids", key: "every_bank:anonymous_bids", reason,
      label: `Every bank: anonymous bids ${b.allowed ? "on" : "off"}`, args: { allowed: b.allowed as boolean, reason } };
  }
  const op = str(b.op), iid = str(b.institution_id), name = str(b.institution_name), reason = str(b.reason);
  if (op === "market.set") return buildMarket(b);
  if (op === "holidays.set") return buildHolidays(b);
  need(OPS.has(op), "Unknown change");
  need(UUID.test(iid), "institution_id is missing or not valid");
  need(name.length > 0 && name.length <= 200, "institution_name is required");
  need(reason.length >= 10, "Give a reason of at least 10 characters");
  if (op === "institution.approve") return { op, key: iid, label: name, args: { institution_id: iid }, reason };
  if (op === "institution.suspend") return { op, key: iid, label: name, args: { institution_id: iid, reason }, reason };
  if (op === "institution.set_bid_disclosure") {
    const mode = str(b.bid_disclosure);
    need(DISCLOSURES.has(mode), "bid_disclosure must be named or anonymous");
    return { op, key: `${iid}:bid_disclosure`, label: `${name}: bids ${mode}`, args: { institution_id: iid, bid_disclosure: mode, reason }, reason };
  }
  if (op === "institution.set_answer_days") {
    const days = b.answer_days;
    need(typeof days === "number" && Number.isInteger(days) && days >= 1 && days <= 30, "Working days: a whole number from 1 to 30");
    return { op, key: `${iid}:answer_days`, label: `${name}: ${days} working days to answer`, args: { institution_id: iid, answer_days: days as number, reason }, reason };
  }
  if (op === "four_eyes.lock" || op === "four_eyes.unlock") {
    const category = str(b.category);
    need(CONTROL.test(category) && !category.startsWith("four_eyes."), "category must be a four-eyes control");
    // One lock change per control at a time; the bank's other changes are not held up.
    return { op, key: `${iid}:four_eyes:${category}`, label: `${name}: ${op === "four_eyes.lock" ? "lock" : "unlock"} ${category}`,
      args: { institution_id: iid, category, reason }, reason };
  }
  if (op === "institution.set_products") {
    const enable = codes(b.enable), disable = codes(b.disable);
    need(enable.length + disable.length > 0, "Choose at least one product to change");
    need(!enable.some((c) => disable.includes(c)), "A product can't be switched on and off together");
    const what = [enable.length && `${enable.length} on`, disable.length && `${disable.length} off`].filter(Boolean).join(", ");
    return { op, key: `${iid}:products`, label: `${name}: ${what}`, args: { institution_id: iid, enable, disable, reason }, reason };
  }
  if (op === "institution.move_to_own_realm") {
    const slug = str(b.portal_slug).toLowerCase();
    need(SLUG.test(slug) && !slug.includes("--"), "The sign-in address must be 3-30 lowercase letters, digits or single hyphens, starting with a letter");
    return { op, key: iid, label: `${name}: ${slug}`, args: { institution_id: iid, portal_slug: slug, reason }, reason };
  }
  if (op === "institution.invite_admin") {
    const email = str(b.email).toLowerCase(), full = str(b.full_name);
    need(EMAIL.test(email) && email.length <= 254, "email is not valid");
    need(full.length >= 2 && full.length <= 200, "full_name is required");
    return { op, key: iid, label: `${name}: ${email}`, args: { institution_id: iid, email, full_name: full, reason }, reason };
  }
  const code = str(b.module_code), status = str(b.status), tier = str(b.plan_tier) || "standard", until = str(b.valid_to);
  need(MODULE.test(code), "module_code is not valid");
  need(STATUSES.has(status), "status is not valid");
  need(TIERS.has(tier), "plan_tier is not valid");
  need(!until || (!Number.isNaN(Date.parse(until)) && Date.parse(until) > Date.now()), "valid_to must be a future date");
  return {
    op, key: `${iid}:${code}`, label: `${name}: ${code}`, reason,
    args: { institution_id: iid, module_code: code, status, plan_tier: tier, ...(until && { valid_to: new Date(until).toISOString() }) },
  };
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
    const actor = bearer(req.headers);
    const list = async (q: Q) => {
      const { rows } = await q("select api.change_request_list(null, kind) as v from unnest(array['institution.', 'entitlement.', 'four_eyes.']) kind");
      return rows.flatMap((r) => r.v ?? []).sort((x: any, y: any) => String(y.created_at).localeCompare(String(x.created_at)));
    };

    try {
      if (req.method === "GET") {
        // The bank list lives in the portal: check the permission in the admin DB first.
        const requests = await deps.withAdmin(staff, meta, async (q) => {
          await q("select api.require_permission('institutions.read')");
          return list(q);
        });
        const view = one(req.query?.view);
        if (view === "controls" || view === "products") {
          const iid = str(one(req.query?.institution_id));
          need(UUID.test(iid), "institution_id is missing or not valid");
          const op = view === "controls" ? "four_eyes.controls" : "institution.products";
          return res.status(200).json({ [view]: await deps.portal("query", { op, args: { institution_id: iid } }, actor) });
        }
        if (one(req.query?.view) === "countries") {
          const asked = await deps.withAdmin(staff, meta, async (q) =>
            (await q("select api.change_request_list(null, 'market.') as v")).rows[0]?.v ?? []);
          const holidaysAsked = await deps.withAdmin(staff, meta, async (q) =>
            (await q("select api.change_request_list(null, 'holidays.') as v")).rows[0]?.v ?? []);
          const [countries, holidays] = await Promise.all([
            deps.portal("query", { op: "markets.list", args: {} }, actor),
            // An older portal-api answers "unknown op": the tab says so, the page still works.
            deps.portal("query", { op: "holidays.list", args: {} }, actor).catch(() => null),
          ]);
          return res.status(200).json({ requests: [...asked, ...holidaysAsked], countries, holidays });
        }
        if (one(req.query?.view) === "groups") {
          return res.status(200).json({ groups: await deps.portal("query", { op: "groups.list", args: {} }, actor) });
        }
        const [institutions, catalog, market] = await Promise.all([
          deps.portal("query", { op: "institutions.list", args: {} }, actor),
          deps.portal("query", { op: "entitlements.catalog", args: {} }, actor),
          // An older portal-api answers "unknown op": the switch is hidden, the page still works.
          deps.portal("query", { op: "marketplace.settings", args: {} }, actor).catch(() => null),
        ]);
        const on = (market as { anonymous_bids_allowed?: unknown } | null)?.anonymous_bids_allowed;
        return res.status(200).json({ institutions, catalog, requests, anonymous_bids: typeof on === "boolean" ? on : null });
      }
      if (req.method !== "POST") {
        res.setHeader("Allow", "GET, POST");
        return res.status(405).json({ error: "Method not allowed" });
      }
      const b = (typeof req.body === "string" ? JSON.parse(req.body) : req.body ?? {}) as Record<string, unknown>;

      switch (b.action) {
        case "request": {
          const r = buildRequest(b);
          const { before, change } = await describeChange(r.op, r.args, deps.portal, actor);
          const out = await deps.withAdmin(staff, meta, async (q) =>
            (await q("select api.change_request_create($1, $2, $3, $4, $5, $6, $7) as v", [r.op, r.key, r.label, r.args, r.reason, before, change])).rows[0]?.v);
          return res.status(200).json({ request: out });
        }
        case "approve": {
          const id = str(b.id), v = version(b.version), note = str(b.note);
          need(UUID.test(id), "id is not valid");
          const { out, op, result } = await deps.withAdmin(staff, meta, async (q) => {
            const a = (await q("select api.change_request_approve($1, $2, $3) as v", [id, v, note || null])).rows[0]?.v;
            await q("select api.change_request_confirm_unchanged($1, $2)", [id, await snapshot(a.command.op, a.command.args, deps.portal, actor)]);
            const result = await deps.portal("commands", a.command, actor);
            const out = (await q("select api.change_request_record_result($1, $2) as v", [id, { data: result }])).rows[0]?.v;
            return { out, op: a.command?.op as string | undefined, result };
          });
          if (op !== "institution.invite_admin" && op !== "institution.move_to_own_realm") {
            return res.status(200).json({ request: out });
          }
          // portal-api emailed the link after its command committed; a failure leaves the
          // admin re-invitable.
          const sent = invitesSentByPortal(result);
          const { email: _e, ...invite } = sent[0] ?? { email: "", error: "portal-api reported no invitation" };
          // move_to_own_realm invites every member again, in the bank's own realm.
          return res.status(200).json({ request: out, invite,
            ...(op === "institution.move_to_own_realm" && { invites: sent }) });
        }
        case "reject": {
          const id = str(b.id), v = version(b.version), note = str(b.note);
          need(UUID.test(id), "id is not valid");
          need(note.length >= 10, "Give a reason of at least 10 characters");
          const out = await deps.withAdmin(staff, meta, async (q) =>
            (await q("select api.change_request_reject($1, $2, $3) as v", [id, v, note])).rows[0]?.v);
          return res.status(200).json({ request: out });
        }
        case "withdraw": {
          const id = str(b.id), v = version(b.version);
          need(UUID.test(id), "id is not valid");
          const out = await deps.withAdmin(staff, meta, async (q) =>
            (await q("select api.change_request_cancel($1, $2) as v", [id, v])).rows[0]?.v);
          return res.status(200).json({ request: out });
        }
        default:
          return res.status(400).json({ error: "Unknown action" });
      }
    } catch (e: any) {
      if (e instanceof Bad || e instanceof ChangeError) return res.status(400).json({ error: e.message });
      if (e instanceof SyntaxError) return res.status(400).json({ error: "Body must be JSON" });
      if (e instanceof PortalApiError) return res.status(e.status).json({ error: e.message, code: e.code });
      const m = dbError(e);
      if (m) return res.status(m.status).json({ error: m.error });
      console.error("institutions admin error", e?.code, e?.message);
      return res.status(500).json({ error: "Something went wrong. Nothing was changed" });
    }
  };
}

export default onlyOn("portal", makeHandler(live));
