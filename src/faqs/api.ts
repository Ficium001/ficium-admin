import { apiFetch } from "../auth/client";
import type { Use } from "../../api/_lib/faqs";

type Text = { topic: string; question: string; answer: string };
export type Faq = Text & {
  id: string; country: string; version: number;
  /** The approved text clients read. Null: they don't see this question. */
  shown: Text | null;
  /** Why it was last rejected. */
  note: string | null;
  waiting_by: string | null; waiting_since: string | null; mine: boolean; edited_by_me: boolean;
  updated_at: string; updated_by: string | null;
};
type Change = { id: number; at: string; action: string; question: string | null; answer: string | null; actor: string; reason: string | null };
export type State = { actor: string; can: { change: boolean; approve: boolean }; faqs: Faq[]; history: Change[] };

export const NAMES = { topic: "Topic", question: "Question", answer: "Answer" } as const;

// Shares the /api/kyc function file; see api/_lib/faqs.ts.
async function call<T = State>(query = "", init?: RequestInit): Promise<T> {
  const r = await apiFetch(`/api/kyc?module=faqs${query}`, { ...init, headers: { "Content-Type": "application/json" } });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(body.error ?? `Request failed (${r.status})`);
  return body as T;
}
const post = (b: Record<string, unknown>) => call("", { method: "POST", body: JSON.stringify(b) });

export const load = () => call();
export const loadUse = async () => (await call<{ use: Use }>("&use=1")).use;

/** What clients read is not this text. */
export const differs = (f: Faq) => !f.shown || (["topic", "question", "answer"] as const).some((k) => f.shown![k] !== f[k]);

export const save = (t: Text & { country: string }, f?: Faq) => post({ op: "save", ...t, ...(f ? { id: f.id, version: f.version } : {}) });
export const ask = (ids: string[]) => post({ op: "ask", ids });
export const hide = (f: Faq, reason: string) => post({ op: "hide", id: f.id, version: f.version, reason });
export const remove = (f: Faq) => post({ op: "delete", id: f.id, version: f.version });
export const order = (country: string, ids: string[]) => post({ op: "order", country, ids });
export const decide = (op: "approve" | "reject" | "withdraw", f: Faq, note?: string) => post({ op, id: f.id, version: f.version, ...(note ? { note } : {}) });
