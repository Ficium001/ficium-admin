import { apiFetch } from "../auth/client";
import type { CatalogProduct, CatalogQuiz } from "./schema";

export type ProductRow = { code: string; sort: number; doc: CatalogProduct; version: number; updated_at: string; updated_by: string | null };
export type Request = {
  id: string; code: string; new_doc: CatalogProduct; current_doc: CatalogProduct | null; reason: string;
  status: "pending" | "approved" | "rejected" | "withdrawn" | "expired";
  maker: string; checker: string | null; decision_note: string | null; created_at: string; expires_at: string;
  decided_at: string | null; version: number; mine: boolean;
};
type Change = { id: number; at: string; action: string; resource: string; actor: string; reason: string | null; requested_by: string | null };
export type State = {
  actor: string; can: { change: boolean; approve: boolean }; published_version: number;
  products: ProductRow[]; quiz: { doc: CatalogQuiz; version: number; updated_at: string; updated_by: string | null };
  requests: Request[]; history: Change[];
};

// Shares the /api/kyc function file (12-function limit on the Vercel plan); see api/_lib/catalog.ts.
async function call(init?: RequestInit): Promise<State> {
  const r = await apiFetch("/api/kyc?module=products", { ...init, headers: { "Content-Type": "application/json" } });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(body.error ?? `Request failed (${r.status})`);
  return body as State;
}
const post = (b: Record<string, unknown>) => call({ method: "POST", body: JSON.stringify(b) });

export const load = () => call();
export const saveProduct = (doc: CatalogProduct, version: number, reason: string, request: boolean) =>
  post({ op: request ? "request" : "save", code: doc.code, doc, version, reason });
export const deleteProduct = (row: ProductRow, reason: string) =>
  post({ op: "delete", code: row.code, version: row.version, reason });
export const reorder = (codes: string[], reason: string) => post({ op: "reorder", codes, reason });
export const saveQuiz = (doc: CatalogQuiz, version: number, reason: string) => post({ op: "quiz", doc, version, reason });
export const decide = (op: "approve" | "reject" | "withdraw", r: Request, note?: string) =>
  post({ op, id: r.id, version: r.version, ...(note ? { note } : {}) });
