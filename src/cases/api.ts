import { apiFetch } from "../auth/client";
import type { DOC_TYPES } from "../../api/_lib/support-cases";
import type { HelpRequest, SentDocument } from "../../api/_lib/app-clients";
export type { HelpRequest, SentDocument };

export type Kind = "complaint" | "problem" | "question" | "feedback";
export type Category = "kyc" | "request" | "bids" | "deal" | "document" | "account" | "app" | "fees" | "privacy" | "conduct" | "other";
export type Channel = "email" | "app" | "phone" | "letter" | "in_person" | "social" | "other";
export type Upheld = "upheld" | "partly" | "not_upheld";
export type Action = "note" | "acknowledge" | "take" | "resolve" | "withdraw" | "reopen" | "referred";
type Event = { at: string; by: string | null; kind: string; text: string };
export type Case = {
  id: string; ref: string; kind: Kind; category: Category; subject: string; detail: string; requester: string; contact: string;
  client_id: string | null; channel: Channel; received_at: string; ack_due_at: string; resolve_due_on: string; days_left: number | null;
  ack_overdue: boolean; acknowledged_at: string | null; status: "open" | "acknowledged" | "resolved" | "withdrawn";
  outcome: string | null; upheld: Upheld | null; redress: string | null; referred_to: string | null; referred_at: string | null;
  resolved_at: string | null; resolved_by: string | null; on_time: boolean | null; owner: string | null; mine: boolean;
  reopened: number; version: number; events: Event[];
  /** Came from the app: replying and answering reach the client there. */
  app_request_id: string | null; app_ref: string | null; document_id: string | null; document_name: string | null; documents: DocumentRequest[];
};
export type DocType = (typeof DOC_TYPES)[number];
export type DocumentRequest = { id: string; case_id: string; case_ref: string; client_id: string; document_id: string; document_name: string; action: "unlock" | "correct";
  days: number | null; doc_type: DocType | null; doc_date: string | null; reason: string; status: "pending" | "approved" | "rejected" | "withdrawn" | "expired";
  maker: string; mine: boolean; checker: string | null; decision_note: string | null; created_at: string; expires_at: string; decided_at: string | null;
  unlocked_until: string | null; version: number };
export type Target = { kind: Kind; ack_hours: number; resolve_days: number; version: number; updated_by: string | null; updated_at: string };
type Register = { received: number; resolved: number; on_time: number; upheld: number; partly: number; not_upheld: number; referred: number;
  by_category: Partial<Record<Category, number>> };
export type View = { actor: string; now: string; today: string; can_manage: boolean; can_resolve_complaint: boolean;
  open: Case[]; closed: Case[]; targets: Target[]; complaints_12m: Register;
  can_request_document: boolean; can_approve_document: boolean; waiting_documents: DocumentRequest[]; taken: string[];
  /** What clients asked in the app, as the app has it now; null when the app did not answer. */
  from_app: HelpRequest[] | null };
export type NewCase = { kind: Kind | ""; category: Category | ""; subject: string; detail: string; requester: string; contact: string;
  client_id: string; channel: Channel | ""; received_at: string };

// Shares the /api/clients function file (12-function limit on the Vercel plan); see api/_lib/support-cases.ts.
async function call(init?: RequestInit): Promise<View> {
  const r = await apiFetch("/api/clients?module=cases", { ...init, headers: { "Content-Type": "application/json" } });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(body.error ?? `Request failed (${r.status})`);
  return body as View;
}
const post = (b: Record<string, unknown>) => call({ method: "POST", body: JSON.stringify(b) });

export const load = () => call();
export const openCase = (n: NewCase) => post({ op: "open", ...n });
export const act = (c: Case, action: Action, input: { text?: string; upheld?: string; redress?: string; at?: string } = {}) =>
  post({ op: "act", id: c.id, version: c.version, action, ...input });
/** Requests nobody has taken yet, oldest first. */
export const fresh = (v: View): HelpRequest[] => (v.from_app ?? []).filter((r) => r.status === "sent" && !v.taken.includes(r.id));
export const take = (r: HelpRequest) => post({ op: "take", request_id: r.id });
export const reply = (c: Case, text: string, needs_client: boolean) => post({ op: "reply", id: c.id, version: c.version, text, needs_client });
export type DocumentInput = { document_id: string; action: "unlock" | "correct"; days?: number; doc_type?: string; doc_date?: string; reason: string };
export const askDocument = (c: Case, input: DocumentInput) => post({ op: "document", id: c.id, ...input });
export const decideDocument = (decision: "approve" | "reject" | "withdraw", r: DocumentRequest, note?: string) =>
  post({ op: "document_decide", id: r.id, version: r.version, decision, note });
export async function sentDocuments(c: Case): Promise<SentDocument[]> {
  const r = await apiFetch(`/api/clients?module=cases&documents=${c.id}`);
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(body.error ?? `Request failed (${r.status})`);
  return body.documents as SentDocument[];
}
export const saveTarget = (t: Target, ack_hours: number, resolve_days: number, reason: string) =>
  post({ op: "target", kind: t.kind, version: t.version, ack_hours, resolve_days, reason });
