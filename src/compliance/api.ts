import { apiFetch } from "../auth/client";

export type Bank = {
  institution_id: string; name: string; institution_type: string; onboarding_stage: string | null;
  is_approved: boolean; is_compliant: boolean; can_bid: boolean; missing_docs: string[];
  waived_until: string | null; waiver_reason: string | null; waiver_revoked_at: string | null; docs_pending: number;
};
export type Doc = {
  id: string; institution_id: string; institution_name: string; doc_type_code: string; doc_type_label: string;
  is_mandatory: boolean; file_name: string; mime_type: string | null; status: "pending" | "approved" | "rejected" | "expired";
  expiry_date: string | null; rejection_reason: string | null; uploaded_at: string; reviewed_at: string | null;
};
export type WaiverRequest = {
  id: string; institution_id: string; institution_name: string; action: "grant" | "revoke"; waived_until: string | null;
  reason: string; status: "pending" | "approved" | "rejected" | "cancelled"; maker_email: string; checker_email: string | null;
  decision_note: string | null; decided_at: string | null; created_at: string; version: number;
};
export type Overview = { overview: Bank[]; requests: WaiverRequest[] };

async function call<T>(init?: RequestInit, query = ""): Promise<T> {
  const r = await apiFetch(`/api/compliance${query}`, { ...init, headers: { "Content-Type": "application/json" } });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(body.error ?? `Request failed (${r.status})`);
  return body as T;
}
const post = <T>(action: string, b: Record<string, unknown>) => call<T>({ method: "POST", body: JSON.stringify({ action, ...b }) });

export const loadOverview = () => call<Overview>();
export const loadDocuments = (institutionId: string) =>
  call<{ documents: Doc[] }>(undefined, `?view=documents&institution_id=${encodeURIComponent(institutionId)}`).then((r) => r.documents);
export const downloadLink = (docId: string) => post<{ url: string; file_name: string }>("download", { doc_id: docId });
export const reviewDocument = (d: Doc, decision: "approve" | "reject", reason: string, expiryDate: string) =>
  post("review", { doc_id: d.id, institution_id: d.institution_id, decision, reason, expiry_date: expiryDate || undefined });
export const askWaiver = (b: Bank, waiverAction: "grant" | "revoke", reason: string, waivedUntil?: string) =>
  post("waiver_request", { institution_id: b.institution_id, institution_name: b.name, waiver_action: waiverAction, reason, waived_until: waivedUntil });
export const approveWaiver = (r: WaiverRequest, note: string) => post("waiver_approve", { id: r.id, version: r.version, note });
export const rejectWaiver = (r: WaiverRequest, note: string) => post("waiver_reject", { id: r.id, version: r.version, note });
export const withdrawWaiver = (r: WaiverRequest) => post("waiver_cancel", { id: r.id, version: r.version });

// ── Required documents (doc_type.set, four-eyes) and staff uploads ─────────────
export type DocType = {
  id: string; code: string; label: string; description: string | null; is_mandatory: boolean;
  applies_to: string[] | null; countries?: string[] | null; sort_order: number; retired_at: string | null; documents: number | string;
};
export type DocTypeDraft = {
  code: string; label: string; description: string; is_mandatory: boolean;
  applies_to: string[] | null; countries: string[] | null; sort_order: number; retired: boolean;
};
export type DocTypeRequest = {
  id: string; op: "doc_type.set"; target_key: string; target_label: string; args: DocTypeDraft;
  reason: string; status: "pending" | "approved" | "rejected" | "cancelled"; maker_email: string;
  checker_email: string | null; decision_note: string | null; decided_at: string | null; created_at: string; version: number;
  change?: { rows: { field: string; before: string | null; after: string | null }[]; described?: boolean } | null;
};
export type DocTypesView = { doc_types: DocType[]; requests: DocTypeRequest[] };

export const loadDocTypes = () => call<DocTypesView>(undefined, "?view=doc_types");
export const askDocType = (d: DocTypeDraft, reason: string) => post("doc_type_request", { ...d, reason });
export const approveDocType = (r: DocTypeRequest, note: string) => post("doc_type_approve", { id: r.id, version: r.version, note });
export const rejectDocType = (r: DocTypeRequest, note: string) => post("doc_type_reject", { id: r.id, version: r.version, note });
export const withdrawDocType = (r: DocTypeRequest) => post("doc_type_cancel", { id: r.id, version: r.version });

export const UPLOAD_TYPES = ["application/pdf", "image/png", "image/jpeg"] as const;
export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;

/**
 * Upload a bank's document on its behalf: a one-time link from the portal, the file goes
 * straight to storage from this browser, then the portal records it (pending; someone else
 * reviews it). Nothing is recorded if the upload itself fails.
 */
export async function uploadForBank(institutionId: string, docTypeId: string, file: File, expiryDate: string,
  put: typeof fetch = fetch) {
  if (!(UPLOAD_TYPES as readonly string[]).includes(file.type)) throw new Error("Upload a PDF, PNG or JPEG file");
  if (file.size === 0 || file.size > MAX_UPLOAD_BYTES) throw new Error("The file must be between 1 byte and 10 MB");
  const link = await post<{ upload_url: string; storage_path: string }>("upload_url", {
    institution_id: institutionId, doc_type_id: docTypeId, file_name: file.name, mime_type: file.type });
  const r = await put(link.upload_url, { method: "PUT", headers: { "Content-Type": file.type }, body: file });
  if (!r.ok) throw new Error(`The file could not be uploaded (${r.status}). Nothing was recorded`);
  return post("upload_register", {
    institution_id: institutionId, doc_type_id: docTypeId, storage_path: link.storage_path,
    file_name: file.name, mime_type: file.type, expiry_date: expiryDate || undefined });
}
