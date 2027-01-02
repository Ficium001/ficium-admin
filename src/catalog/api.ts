import { apiFetch } from "../auth/client";
import type { CatalogProduct, CatalogQuiz } from "./schema";

export type ProductRow = { code: string; sort: number; doc: CatalogProduct; version: number; updated_at: string; updated_by: string | null };
export type Request = {
  id: string; code: string; new_doc: CatalogProduct; current_doc: CatalogProduct | null; reason: string;
  status: "pending" | "approved" | "rejected" | "withdrawn" | "expired";
  maker: string; checker: string | null; decision_note: string | null; created_at: string; expires_at: string;
  decided_at: string | null; version: number; mine: boolean;
  /** Whose catalogue. Not sent before 0038_countries: Mauritius. */
  country?: string; currency?: string;
};
type Change = { id: number; at: string; action: string; resource: string; actor: string; reason: string | null; requested_by: string | null };
type Market = { country: string; name: string; currency: string; status: "draft" | "live" | "paused"; products: number; offered: number; pending: number };
export type State = {
  country: string; currency: string; countries: Market[];
  actor: string; can: { change: boolean; approve: boolean }; published_version: number;
  products: ProductRow[]; quiz: { doc: CatalogQuiz; version: number; updated_at: string; updated_by: string | null };
  requests: Request[]; history: Change[];
};

// Shares the /api/kyc function file; see api/_lib/catalog.ts.
async function call(init?: RequestInit, country = "MU"): Promise<State> {
  const r = await apiFetch(`/api/kyc?module=products${country === "MU" ? "" : `&country=${country}`}`, { ...init, headers: { "Content-Type": "application/json" } });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(body.error ?? `Request failed (${r.status})`);
  return { country: "MU", currency: "MUR", countries: [], ...body } as State;
}
const post = (b: Record<string, unknown>) => call({ method: "POST", body: JSON.stringify(b) });

export const load = (country?: string) => call(undefined, country);
export const saveProduct = (country: string, doc: CatalogProduct, version: number, reason: string, request: boolean) =>
  post({ country, op: request ? "request" : "save", code: doc.code, doc, version, reason });
export const deleteProduct = (country: string, row: ProductRow, reason: string) =>
  post({ country, op: "delete", code: row.code, version: row.version, reason });
export const reorder = (country: string, codes: string[], reason: string) => post({ country, op: "reorder", codes, reason });
export const saveQuiz = (country: string, doc: CatalogQuiz, version: number, reason: string) => post({ country, op: "quiz", doc, version, reason });
export const decide = (op: "approve" | "reject" | "withdraw", r: Request, note?: string) =>
  post({ country: r.country, op, id: r.id, version: r.version, ...(note ? { note } : {}) });
