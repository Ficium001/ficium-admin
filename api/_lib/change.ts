/**
 * Four-eyes "show the change": for every portal change request, what the
 * record looks like NOW (read from portal-api when the request is made) and
 * what it will be after approval, as plain rows a person can check.
 *
 * snapshotAndRows() runs when a request is made: `before` is frozen in the
 * admin DB with the rows. At approval the backend reads the portal again and
 * the admin DB refuses (api.change_request_confirm_unchanged) if `before` no
 * longer matches, so nobody approves a change against a record that moved.
 * Snapshots are plain JSON objects built only from portal state, never from
 * the browser.
 */
import { MARKET_FIELDS, MARKET_KEYS, marketWords, type MarketRules } from "./market-fields.js";
import type { PortalCall } from "./portal-call.js";
import { describeModel, modelOf, type ModelLike } from "./fee-model.js";

export type ChangeRow = { field: string; before: string | null; after: string | null };
export type Change = { rows: ChangeRow[]; described: true };
export type Snapshot = Record<string, unknown>;

type Ent = { module_code: string; status: string; plan_tier: string | null; valid_to: string | null };
type Mod = { module_code: string; name: string; in_every_package?: boolean };
type Inst = {
  institution_id: string; name: string; approved: boolean; suspended_at: string | null;
  active_members: number | string; entitlements: Ent[]; bid_disclosure?: string; answer_days?: number;
  portal_slug?: string | null; keycloak_realm?: string | null;
};
type Holidays = { country: string; name: string; year: number | string; days: Record<string, string>; checked: boolean };
type Rule = ModelLike & {
  rule_id: string; institution_id: string | null; product_code: string | null; rate: string | null;
  effective_from: string; ended_on: string | null;
};
type Control = {
  category: string; label: string; screen: string; platform_locked: boolean;
  ficium_locked: boolean; ficium_reason: string | null; enabled: boolean;
};
type Application = {
  request_id: string; status: string; institution_name: string; contact_name: string; contact_email: string;
};

type DocType = {
  code: string; label: string; description: string | null; is_mandatory: boolean;
  applies_to: string[] | null; countries?: string[] | null; sort_order: number; retired_at: string | null;
};

type Product = { code: string; label: string; active: boolean; enabled: boolean };
type Country = { country: string; name: string } & MarketRules;

export class ChangeError extends Error {}

export const INSTITUTION_TYPE_LABEL: Record<string, string> = {
  commercial_bank: "Commercial banks", fintech: "Fintechs", micro_credit: "Micro-credit", leasing: "Leasing",
  insurance: "Insurance", cooperative: "Cooperatives", other: "Other",
};
const inCountries = (v: unknown) => (Array.isArray(v) && v.length ? v.join(", ") : "Every country");
const appliesTo = (v: unknown) => (Array.isArray(v) && v.length
  ? v.map((t) => INSTITUTION_TYPE_LABEL[String(t)] ?? String(t)).join(", ") : "Every bank");

const day = (v: unknown) => (v ? String(v).slice(0, 10) : null);
export const pct = (fraction: unknown) => {
  const n = Number(fraction);
  return Number.isFinite(n) ? `${(n * 100).toFixed(2).replace(/\.?0+$/, "")}%` : String(fraction);
};
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1).replace(/_/g, " ");
const instStatus = (i: Inst) => (i.suspended_at ? "Suspended" : i.approved ? "Active" : "Not yet approved");
const APP_STATUS: Record<string, string> = {
  submitted: "Submitted", in_review: "In review", info_requested: "Information requested",
  approved: "Approved, awaiting contract", rejected: "Rejected", provisioned: "Provisioned",
};
const MODEL: Record<string, string> = { saas: "SaaS", paas: "PaaS", on_prem: "On premises" };

async function institution(portal: PortalCall, actor: string, iid: string): Promise<Inst> {
  const all = (await portal("query", { op: "institutions.list", args: {} }, actor)) as Inst[];
  const i = all.find((x) => x.institution_id === iid);
  if (!i) throw new ChangeError("That bank was not found in the portal");
  return i;
}

const productCodes = (args: Record<string, unknown>) => [...(args.enable as string[]), ...(args.disable as string[])];

/** The state that matters to this op, read from the portal. Deterministic: same portal state, same JSON. */
export async function snapshot(op: string, args: Record<string, unknown>, portal: PortalCall, actor: string): Promise<Snapshot> {
  switch (op) {
    case "institution.approve":
    case "institution.suspend": {
      const i = await institution(portal, actor, String(args.institution_id));
      return { status: instStatus(i) };
    }
    case "institution.invite_admin": {
      const i = await institution(portal, actor, String(args.institution_id));
      return { active_members: Number(i.active_members) };
    }
    case "institution.set_bid_disclosure": {
      const i = await institution(portal, actor, String(args.institution_id));
      return { bid_disclosure: i.bid_disclosure ?? "named" };
    }
    case "institution.set_answer_days": {
      const i = await institution(portal, actor, String(args.institution_id));
      return { answer_days: i.answer_days ?? null };
    }
    case "institution.set_anonymous_bids": {
      const s = (await portal("query", { op: "marketplace.settings", args: {} }, actor)) as { anonymous_bids_allowed: boolean };
      return { anonymous_bids_allowed: s.anonymous_bids_allowed };
    }
    case "institution.set_products": {
      const all = (await portal("query", { op: "institution.products", args: { institution_id: args.institution_id } }, actor)) as Product[];
      return { products: productCodes(args).map((code) => {
        const p = all.find((x) => x.code === code);
        if (!p) throw new ChangeError(`The product ${code} was not found in the portal`);
        return { code, label: p.label, active: p.active, enabled: p.enabled };
      }) };
    }
    case "institution.move_to_own_realm": {
      const i = await institution(portal, actor, String(args.institution_id));
      return { active_members: Number(i.active_members), keycloak_realm: i.keycloak_realm ?? null };
    }
    case "four_eyes.lock":
    case "four_eyes.unlock": {
      const all = (await portal("query", { op: "four_eyes.controls", args: { institution_id: args.institution_id } }, actor)) as Control[];
      const c = all.find((x) => x.category === args.category);
      if (!c) throw new ChangeError("That control was not found in the portal");
      if (c.platform_locked) throw new ChangeError(`${c.label} is already locked on for every bank`);
      return { label: c.label, screen: c.screen, ficium_locked: c.ficium_locked, enabled: c.enabled };
    }
    case "entitlement.set": {
      const catalog = (await portal("query", { op: "entitlements.catalog", args: {} }, actor)) as Mod[];
      const m = catalog.find((x) => x.module_code === args.module_code);
      if (m?.in_every_package) throw new ChangeError(`${m.name} is in every package, so every bank already has it`);
      const i = await institution(portal, actor, String(args.institution_id));
      const e = (i.entitlements ?? []).find((x) => x.module_code === args.module_code);
      return e ? { exists: true, status: e.status, plan_tier: e.plan_tier, valid_to: day(e.valid_to) } : { exists: false };
    }
    case "commission.set": {
      const rules = (await portal("query", { op: "commission.rules", args: {} }, actor)) as Rule[];
      const r = rules.find((x) => x.ended_on == null
        && (x.institution_id ?? null) === (args.institution_id ?? null)
        && (x.product_code ?? null) === (args.product_code ?? null));
      return r ? { exists: true, rule_id: r.rule_id, ...modelOf(r), effective_from: day(r.effective_from) } : { exists: false };
    }
    case "commission.end": {
      const rules = (await portal("query", { op: "commission.rules", args: {} }, actor)) as Rule[];
      const r = rules.find((x) => x.rule_id === args.rule_id);
      if (!r) throw new ChangeError("That commission rule was not found in the portal");
      return { ...modelOf(r), effective_from: day(r.effective_from), ended_on: day(r.ended_on) };
    }
    case "market.set": {
      const all = (await portal("query", { op: "markets.list", args: {} }, actor)) as Country[];
      const c = all.find((x) => x.country === args.country);
      if (!c) throw new ChangeError("That country was not found in the portal");
      return { name: c.name, ...Object.fromEntries(MARKET_KEYS.filter((k) => k in args).map((k) => [k, c[k]])) };
    }
    case "holidays.set": {
      const all = (await portal("query", { op: "holidays.list", args: {} }, actor)) as Holidays[];
      const y = all.find((x) => x.country === args.country && Number(x.year) === args.year);
      return y ? { exists: true, name: y.name, days: y.days, checked: y.checked } : { exists: false };
    }
    case "doc_type.set": {
      const all = (await portal("query", { op: "doc_types.list", args: {} }, actor)) as DocType[];
      const t = all.find((x) => x.code === args.code);
      return t ? { exists: true, label: t.label, description: t.description ?? null, is_mandatory: t.is_mandatory,
        applies_to: t.applies_to ?? null, countries: t.countries ?? null, sort_order: t.sort_order, retired: t.retired_at != null } : { exists: false };
    }
    case "institution.provision": {
      const apps = (await portal("query", { op: "access_requests.list", args: { status: "open" } }, actor)) as Application[];
      const a = apps.find((x) => x.request_id === args.request_id);
      if (!a) throw new ChangeError("That application is no longer open");
      return { status: a.status, institution_name: a.institution_name, contact_name: a.contact_name, contact_email: a.contact_email };
    }
    default:
      throw new ChangeError("Unknown change");
  }
}

/** Plain rows: Field | Now | After approval. `before: null` means "nothing yet". */
export function rows(op: string, args: Record<string, unknown>, s: Snapshot): ChangeRow[] {
  const a = (k: string) => (args[k] == null ? null : String(args[k]));
  switch (op) {
    case "institution.approve":
      return [{ field: "Status", before: String(s.status), after: "Active" }];
    case "institution.suspend":
      return [{ field: "Status", before: String(s.status), after: "Suspended" },
              { field: "Effect", before: null, after: "Its users can no longer sign in or bid" }];
    case "institution.move_to_own_realm":
      return [{ field: "Sign-in", before: "Ficium's shared sign-in", after: `${a("portal_slug")}${process.env.BANK_HOST_SUFFIX || ".portal.ficium.net"} (own rules)` },
              { field: "Users", before: `${s.active_members} active`,
                after: "Each emailed to set a new password and second factor; old sign-ins stop" }];
    case "institution.set_products": {
      const off = (args.disable as string[]).length > 0;
      return [
        ...(s.products as Product[]).map((p) => ({ field: p.label, before: p.enabled ? "On" : "Off",
          after: (args.enable as string[]).includes(p.code) ? "On" : "Off" })),
        ...(off ? [{ field: "Offers already made", before: null, after: "Stay open to clients, but can't be improved while the product is off" }] : []),
      ];
    }
    case "institution.invite_admin":
      return [{ field: "Active users", before: String(s.active_members), after: String(s.active_members) },
              { field: "First administrator", before: "None", after: `${a("full_name")} (${a("email")})` }];
    case "institution.set_bid_disclosure": {
      const label = (m: unknown) => (m === "anonymous" ? "Anonymous" : "With its name");
      return [
        { field: "Bids", before: label(s.bid_disclosure), after: label(args.bid_disclosure) },
        { field: "Borrower sees", before: s.bid_disclosure === "anonymous" ? "\"Anonymous institution\"" : "The bank's name",
          after: args.bid_disclosure === "anonymous" ? "\"Anonymous institution\"" : "The bank's name" },
        { field: "Bank sees", before: s.bid_disclosure === "anonymous" ? "Anonymous borrower" : "Borrower's identity, if the borrower agreed",
          after: args.bid_disclosure === "anonymous" ? "Anonymous borrower" : "Borrower's identity, if the borrower agreed" },
        { field: "Applies to", before: null, after: "Bids placed after approval (existing bids keep their mode)" },
      ];
    }
    case "institution.set_answer_days":
      return [
        { field: "Working days to answer a client who accepted", before: s.answer_days == null ? null : String(s.answer_days), after: String(args.answer_days) },
        { field: "Applies to", before: null, after: "Offers accepted after approval (dates clients already have stay the same)" },
      ];
    case "institution.set_anonymous_bids": {
      const label = (on: unknown) => (on ? "On" : "Off");
      const sees = (on: unknown) => (on ? "\"Anonymous institution\" for the banks set to bid anonymously" : "Every bank's name");
      return [
        { field: "Anonymous bids", before: label(s.anonymous_bids_allowed), after: label(args.allowed) },
        { field: "Borrower sees", before: sees(s.anonymous_bids_allowed), after: sees(args.allowed) },
        { field: "Applies to", before: null, after: "Bids placed after approval, by every bank (existing bids keep their mode)" },
      ];
    }
    case "four_eyes.lock":
    case "four_eyes.unlock": {
      const state = (locked: unknown, on: unknown) => (locked ? "Locked on by Ficium" : `Bank's choice (now ${on ? "on" : "off"})`);
      const lock = op === "four_eyes.lock";
      return [
        { field: "Control", before: null, after: `${String(s.label)} (${String(s.screen)})` },
        { field: "Four-eyes", before: state(s.ficium_locked, s.enabled), after: lock ? "Locked on by Ficium" : "Bank's choice (stays on until the bank asks to switch it off)" },
        ...(lock ? [{ field: "Effect", before: null, after: "Switched on now; any request by the bank to switch it off is withdrawn" }] : []),
      ];
    }
    case "entitlement.set": {
      const had = s.exists === true;
      return [
        { field: "Module", before: had ? a("module_code") : "Not granted", after: a("module_code") },
        { field: "Status", before: had ? cap(String(s.status)) : null, after: cap(String(args.status)) },
        { field: "Plan", before: had && s.plan_tier ? cap(String(s.plan_tier)) : null, after: cap(String(args.plan_tier ?? "standard")) },
        { field: "Valid until", before: had ? (s.valid_to ? String(s.valid_to) : "No end date") : null,
          after: args.valid_to ? day(args.valid_to) : "No end date" },
      ];
    }
    case "commission.set": {
      const had = s.exists === true;
      const out: ChangeRow[] = [
        { field: "Fee", before: had ? describeModel(s as ModelLike) : "No rule of its own", after: describeModel(args as ModelLike) },
        { field: "Applies from", before: had ? String(s.effective_from) : null, after: day(args.effective_from) },
      ];
      if (had) out.push({ field: "Current rule ends", before: "Open", after: day(args.effective_from) });
      return out;
    }
    case "commission.end":
      return [{ field: "Fee", before: describeModel(s as ModelLike), after: describeModel(s as ModelLike) },
              { field: "In force from", before: String(s.effective_from), after: String(s.effective_from) },
              { field: "Ends on", before: s.ended_on ? String(s.ended_on) : "Open", after: day(args.ended_on) }];
    case "market.set":
      return [
        { field: "Country", before: null, after: String(s.name) },
        ...MARKET_KEYS.filter((k) => k in args).map((k) => ({ field: MARKET_FIELDS[k].label, before: marketWords(k, s[k]), after: marketWords(k, args[k]) })),
        ...(args.reviewed_by ? [{ field: "Rules reviewed by", before: null, after: a("reviewed_by") }] : []),
        { field: "Applies to", before: null, after: args.status === "draft" ? "New offers in this country stop. Offers already made stand"
          : "Offers made or improved after approval. Existing offers keep their wording and figure" },
      ];
    case "holidays.set": {
      const was = (s.days ?? {}) as Record<string, string>, now = args.days as Record<string, string>;
      const words = (d: Record<string, string>, not: Record<string, string>) =>
        Object.keys(d).sort().filter((k) => not[k] !== d[k]).map((k) => `${day(k)} ${d[k]}`).join(", ") || "None";
      const status = (checked: unknown) => (checked ? "Checked by Ficium" : "Loaded online, not checked");
      return [
        { field: "Country and year", before: null, after: `${String(s.name ?? args.country)} ${String(args.year)}` },
        { field: "Days off", before: s.exists ? `${Object.keys(was).length} days` : "No list yet", after: `${Object.keys(now).length} days` },
        { field: "Added or renamed", before: null, after: words(now, was) },
        { field: "Removed or renamed", before: words(was, now), after: null },
        { field: "Status", before: s.exists ? status(s.checked) : null, after: status(true) },
        { field: "Applies to", before: null, after: "Every bank in the country that doesn't work on public holidays. Deadlines of deals under way move" },
      ].filter((r) => !(r.field.includes("renamed") && (r.after ?? r.before) === "None"));
    }
    case "doc_type.set": {
      const had = s.exists === true;
      const status = (retired: unknown) => (retired ? "Retired" : "In use");
      return [
        { field: "Document", before: had ? String(s.label) : "New document type", after: a("label") },
        { field: "Code", before: had ? a("code") : null, after: a("code") },
        { field: "Required to bid", before: had ? (s.is_mandatory ? "Yes" : "No (optional)") : null,
          after: args.is_mandatory ? "Yes" : "No (optional)" },
        { field: "Applies to", before: had ? appliesTo(s.applies_to) : null, after: appliesTo(args.applies_to) },
        { field: "Countries", before: had ? inCountries(s.countries) : null, after: inCountries(args.countries) },
        { field: "Description", before: had ? (s.description ? String(s.description) : "None") : null,
          after: args.description ? String(args.description) : "None" },
        { field: "Status", before: had ? status(s.retired) : null, after: status(args.retired) },
      ];
    }
    case "institution.provision":
      return [
        { field: "Application", before: APP_STATUS[String(s.status)] ?? String(s.status), after: "Provisioned" },
        { field: "New bank", before: null, after: String(s.institution_name) },
        ...provisionAdmins(args, s).map((x, i) => ({
          field: i === 0 ? "Administrator (primary)" : "Administrator", before: null, after: `${x.name} (${x.email})`,
        })),
        { field: "Contract", before: null, after: a("contract_reference") },
        { field: "Deployment", before: null, after: MODEL[String(args.deployment_model)] ?? a("deployment_model") },
      ];
    default:
      throw new ChangeError("Unknown change");
  }
}

/** Who institution.provision creates: args.admins, else the application's contact (+ a corrected second). */
function provisionAdmins(args: Record<string, unknown>, s: Snapshot): Array<{ name: string; email: string }> {
  if (Array.isArray(args.admins)) {
    return (args.admins as Array<Record<string, unknown>>).map((x) => ({ name: String(x.name), email: String(x.email) }));
  }
  const out = [{ name: String(s.contact_name), email: String(s.contact_email) }];
  if (args.second_admin_email) out.push({ name: String(args.second_admin_name), email: String(args.second_admin_email) });
  return out;
}

const sameDays = (a: Record<string, string>, b: Record<string, string>) => {
  const k = Object.keys(a);
  return k.length === Object.keys(b).length && k.every((d) => a[d] === b[d]);
};

/** For a new request: freeze what it is now and what it will be. */
export async function describeChange(op: string, args: Record<string, unknown>, portal: PortalCall, actor: string) {
  const before = await snapshot(op, args, portal, actor);
  if (op === "institution.provision" && before.status !== "approved") {
    throw new ChangeError("Only an approved application can be provisioned");
  }
  if (op === "institution.move_to_own_realm" && before.keycloak_realm) {
    throw new ChangeError("This bank already has its own sign-in");
  }
  if (op === "institution.set_anonymous_bids" && before.anonymous_bids_allowed === args.allowed) {
    throw new ChangeError(`Anonymous bids are already ${args.allowed ? "on" : "off"}`);
  }
  if (op === "market.set" && MARKET_KEYS.every((k) => !(k in args) || before[k] === args[k])) {
    throw new ChangeError("Nothing would change");
  }
  if (op === "holidays.set" && before.checked && sameDays(before.days as Record<string, string>, args.days as Record<string, string>)) {
    throw new ChangeError("Nothing would change");
  }
  if (op === "institution.set_products") {
    for (const p of before.products as Product[]) {
      const on = (args.enable as string[]).includes(p.code);
      if (p.enabled === on) throw new ChangeError(`${p.label} is already ${on ? "on" : "off"} for this bank`);
      if (on && !p.active) throw new ChangeError(`${p.label} is no longer offered on Ficium`);
    }
  }
  if (op === "four_eyes.lock" && before.ficium_locked) throw new ChangeError("Ficium has already locked this control for this bank");
  if (op === "four_eyes.unlock" && !before.ficium_locked) throw new ChangeError("This control isn't locked for this bank");
  const change: Change = { rows: rows(op, args, before), described: true };
  return { before, change };
}
