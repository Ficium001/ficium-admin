import { apiFetch } from "../auth/client";

/** What a borrower meets in a country. Empty while it is being set up: null. */
export type Rules = {
  name: string; timezone: string; id_name: string; dial_code: string | null; mobile_lengths: number[] | null;
  mobile_starts: string[]; mobile_example: string | null; ordinary_salary: number | null;
};
export type Status = "draft" | "live" | "paused";
export type Country = {
  country: string; currency: string; rules: Rules; status: Status; version: number; opened_at: string | null; updated_at: string; updated_by: string | null;
  missing: string[]; products: number; offered: number;
};
export type Request = {
  id: string; country: string; name: string; currency: string; new_rules: Rules; new_status: Status; old_rules: Rules; old_status: Status; reason: string;
  status: "pending" | "approved" | "rejected" | "withdrawn" | "expired"; maker: string; checker: string | null; decision_note: string | null;
  created_at: string; expires_at: string; decided_at: string | null; version: number; mine: boolean;
};
export type State = {
  actor: string; can: { change: boolean; approve: boolean }; countries: Country[]; requests: Request[];
  history: { id: number; at: string; action: string; country: string; actor: string; reason: string | null; requested_by: string | null }[];
};

// Shares the /api/kyc function file; see api/_lib/markets.ts.
async function call(body?: Record<string, unknown>): Promise<State> {
  const r = await apiFetch("/api/kyc?module=markets", { ...(body && { method: "POST", body: JSON.stringify(body) }), headers: { "Content-Type": "application/json" } });
  const got = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(got.error ?? `Request failed (${r.status})`);
  return got as State;
}

export const load = () => call();
export const add = (country: string, currency: string, rules: Rules, like: string, reason: string) => call({ op: "add", country, currency, rules, like, reason });
export const save = (c: Country, rules: Rules, reason: string) => call({ op: "save", country: c.country, rules, version: c.version, reason });
export const request = (c: Country, rules: Rules, status: Status, reason: string) => call({ op: "request", country: c.country, rules, status, version: c.version, reason });
export const decide = (op: "approve" | "reject" | "withdraw", r: Request, note?: string) => call({ op, id: r.id, version: r.version, ...(note ? { note } : {}) });
