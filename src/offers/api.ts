import type { Use } from "../../api/offers";
import type { OfferDraft } from "../../api/_lib/offers";
import { apiFetch } from "../auth/client";

export type Category = { code: string; label: string; used: number };
/** What the form needs of a product (Setup > Products). */
export type Product = {
  code: string; label: string; productType: string; active: boolean;
  minAmount: number; maxAmount: number; defaultAmount: number; minTerm: number; maxTerm: number; defaultTerm: number;
  exampleRatePct?: number; maxPaySharePct?: number;
};
/** Fields without a value are left out. */
export type Draft = Pick<OfferDraft, "category" | "product" | "title" | "text" | "days"> & Partial<OfferDraft>;
export type Post = Draft & {
  id: string; country: string; version: number;
  /** As approved, with the moments it starts and ends. Null: clients never saw it. */
  shown: (Draft & { from: string; until: string }) | null;
  /** Why it was last rejected. */
  note: string | null;
  waiting_by: string | null; waiting_since: string | null; mine: boolean; edited_by_me: boolean;
  updated_at: string; updated_by: string;
};
type Change = { id: number; at: string; action: string; post: (Partial<Draft> & { label?: string }) | null; actor: string; reason: string | null };
export type State = { actor: string; can: { change: boolean; approve: boolean }; categories: Category[]; products: Product[]; posts: Post[]; history: Change[] };

async function call<T = State>(query = "", init?: RequestInit): Promise<T> {
  const r = await apiFetch(`/api/offers${query}`, init);
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(body.error ?? `Request failed (${r.status})`);
  return body as T;
}
const post = (b: Record<string, unknown>) => call("", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(b) });

export const load = () => call();
/** The last so many days; 0: since each was first shown. With a post, that one alone. */
export const loadUse = async (days = 0, post?: string) => (await call<{ use: Use }>(`?use=1&days=${days}${post ? `&post=${post}` : ""}`)).use;

export const save = (offer: Draft, country: string, ask: boolean, p?: Post) => post({ op: "save", country, offer, ask, ...(p ? { id: p.id, version: p.version } : {}) });
export const stop = (p: Post, reason: string) => post({ op: "stop", id: p.id, version: p.version, reason });
export const remove = (p: Post) => post({ op: "delete", id: p.id, version: p.version });
export const decide = (op: "approve" | "reject" | "withdraw", p: Post, note?: string) => post({ op, id: p.id, version: p.version, ...(note ? { note } : {}) });
export const saveCategory = (label: string, code?: string) => post({ op: "category-save", label, ...(code ? { code } : {}) });
export const orderCategories = (codes: string[]) => post({ op: "category-order", codes });
export const removeCategory = (code: string) => post({ op: "category-delete", code });

export async function upload(file: File): Promise<string> {
  const r = await apiFetch("/api/offer-media", { method: "POST", headers: { "Content-Type": file.type }, body: file });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(body.error ?? `Upload failed (${r.status})`);
  return body.url as string;
}
