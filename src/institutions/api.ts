import type { ChangeRow } from "../shared/ChangeTable";
import type { MarketRules } from "../../api/_lib/market-fields";
import { apiFetch } from "../auth/client";

type Entitlement = { module_code: string; status: string; plan_tier: string; valid_to: string | null };
export type Institution = {
  institution_id: string; name: string; legal_name: string; institution_type: string; country: string;
  onboarding_stage: string; approved: boolean; approved_at: string | null; suspended_at: string | null;
  suspension_reason: string | null; primary_contact_name: string | null; primary_contact_email: string | null;
  created_at: string; active_members: number; active_admins?: number;
  /** Products it may bid on. */
  products_on?: number;
  entitlements: Entitlement[];
  bid_disclosure?: "named" | "anonymous";
  /** Working days it has to say yes or no to a client who accepted; missing while portal-api does not have it. */
  answer_days?: number;
  /** Its own sign-in (ADR 0009); null while it still uses Ficium's shared sign-in. */
  portal_slug?: string | null; keycloak_realm?: string | null;
};
export type Module = {
  module_code: string; name: string; description: string | null; billing_model: string;
  /** Every bank has it, so there is nothing to grant (portal-api db/136); missing while portal-api does not say. */
  in_every_package?: boolean;
};
export type ChangeRequest = {
  id: string; op: "institution.approve" | "institution.suspend" | "entitlement.set" | "institution.invite_admin"
    | "institution.set_bid_disclosure" | "institution.set_answer_days" | "institution.set_anonymous_bids"
    | "institution.move_to_own_realm"
    | "institution.set_products"
    | "four_eyes.lock" | "four_eyes.unlock"
    | "market.set" | "holidays.set"
    | "institution.provision";   // shown here once decided (created on the Applications page)
  target_key: string; target_label: string;
  args: Record<string, unknown>; reason: string; status: "pending" | "approved" | "rejected" | "cancelled";
  maker_email: string; checker_email: string | null; decision_note: string | null; decided_at: string | null;
  created_at: string; version: number;
  change?: { rows: ChangeRow[]; described?: boolean } | null;
};
/** anonymous_bids: may banks bid anonymously at all; null while portal-api does not have the switch. */
export type View = { institutions: Institution[]; catalog: Module[]; requests: ChangeRequest[]; anonymous_bids?: boolean | null };

async function call<T>(init?: RequestInit): Promise<T> {
  const r = await apiFetch("/api/institutions", { ...init, headers: { "Content-Type": "application/json" } });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(body.error ?? `Request failed (${r.status})`);
  return body as T;
}
const post = <T>(action: string, b: Record<string, unknown>) => call<T>({ method: "POST", body: JSON.stringify({ action, ...b }) });

/** One of a bank's four-eyes controls, as portal-api reports it (db/109). */
export type Control = {
  category: string; label: string; screen: string; sort_order: number;
  platform_locked: boolean; platform_reason: string | null;
  ficium_locked: boolean; ficium_reason: string | null; ficium_locked_at: string | null;
  enabled: boolean;
};

/** A product and whether one bank may bid on it. */
export type BankProduct = {
  code: string; label: string; pricing: "instalment_loan" | "revolving" | "pays_customer";
  active: boolean; enabled: boolean; has_limits: boolean; live_offers: number;
};

export const load = () => call<View>();
async function ofBank<T>(view: "controls" | "products", institutionId: string): Promise<T> {
  const r = await apiFetch(`/api/institutions?view=${view}&institution_id=${encodeURIComponent(institutionId)}`);
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(body.error ?? `Request failed (${r.status})`);
  return body[view] as T;
}
export const loadControls = (institutionId: string) => ofBank<Control[]>("controls", institutionId);
export const loadProducts = (institutionId: string) => ofBank<BankProduct[]>("products", institutionId);
/** A country's wording for the yearly cost of a loan, as portal-api reports it (db/111). */
export type Country = {
  country: string; name: string; currency: string; status: "live" | "draft";
  apr_label: string; apr_note: string; apr_method: "nominal" | "effective";
  reviewed_by?: string | null; updated_at: string; live_offers: number | string; banks?: number | string;
} & Partial<Omit<MarketRules, "status" | "apr_label" | "apr_note" | "apr_method">>;
/** The public holidays of one country and year (portal-api db/145). */
export type Holidays = {
  id: string; country: string; name: string; year: number; days: Record<string, string>; source: string;
  /** By Ficium. Until then the list follows the online source by itself. */
  checked: boolean;
  /** What the online source says, where it differs from the checked list. */
  online: Record<string, string> | null; online_at: string | null; updated_at: string; banks: number | string;
};
type CountriesView = { countries: Country[]; requests: ChangeRequest[]; holidays: Holidays[] | null };
export async function loadCountries(): Promise<CountriesView> {
  const r = await apiFetch("/api/institutions?view=countries");
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(body.error ?? `Request failed (${r.status})`);
  return body as CountriesView;
}
export const ask = (b: Record<string, unknown>) => post("request", b);
export type Invite = { email_sent: boolean } | { error: string };
export const approve = (r: ChangeRequest, note: string) => post<{ invite?: Invite }>("approve", { id: r.id, version: r.version, note });
export const reject = (r: ChangeRequest, note: string) => post("reject", { id: r.id, version: r.version, note });
export const withdraw = (r: ChangeRequest) => post("withdraw", { id: r.id, version: r.version });
