/**
 * Putting right a document a client sent to a bank: unlock it, so the client can send another in its place, or correct
 * its type or date. Nobody at Ficium can replace the file. When the client asked for it in the app, one admin decides;
 * anything staff raise waits for a second one. The database enforces all of it (app_admin 0027).
 */
import { useEffect, useState } from "react";
import { askDocument, sentDocuments, type Case, type DocType, type DocumentRequest, type SentDocument, type View } from "./api";

export const DOC_TYPE: Record<DocType, string> = {
  title_deed: "Title deed", valuation_report: "Valuation report", land_registry_extract: "Land registry extract", payslip: "Payslip", employment_letter: "Employment letter",
  tax_return: "Tax return", bank_statement: "Bank statement", loan_statement: "Loan statement", credit_card_statement: "Credit card statement", brn_certificate: "BRN certificate",
  audited_accounts: "Audited accounts", insurance_policy: "Insurance policy", other: "Other",
};
const DAY = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "Indian/Mauritius" });
const day = (iso: string) => DAY.format(new Date(iso));

export const documentSays = (r: Pick<DocumentRequest, "action" | "document_name" | "days" | "doc_type" | "doc_date">): string =>
  r.action === "unlock" ? `Unlock ${r.document_name} for ${r.days} day${r.days === 1 ? "" : "s"}`
    : `Correct ${r.document_name}: ${[r.doc_type && `type to ${DOC_TYPE[r.doc_type].toLowerCase()}`, r.doc_date && `date to ${day(r.doc_date)}`].filter(Boolean).join(" and ")}`;

const BANK: Record<string, string> = { received: "the bank has it", verified: "the bank has verified it", rejected: "the bank sent it back", required: "the bank is waiting for it", waived: "the bank no longer needs it" };
export const atBank = (d: SentDocument) => d.sent_for.map((s) => `${s.item}: ${BANK[s.status] ?? s.status}`).join("; ");

export function DocumentRequests({ list }: { list: DocumentRequest[] }) {
  if (list.length === 0) return null;
  const state = (r: DocumentRequest) => r.status === "approved" ? `Approved by ${r.checker}${r.unlocked_until ? `, open until ${day(r.unlocked_until)}` : ""}`
    : r.status === "pending" ? "Waiting for a second admin (Approvals)" : r.status === "rejected" ? `Refused by ${r.checker}: ${r.decision_note}` : r.status === "expired" ? "Expired before anyone decided" : "Withdrawn";
  return <ul className="bullets" aria-label="Decisions about documents">{list.map((r) => <li key={r.id}>{documentSays(r)}. <span className="muted">Asked by {r.maker}. {state(r)}.</span></li>)}</ul>;
}

export function DocumentForm({ c, view, onCancel, onChange }: { c: Case; view: View; onCancel: () => void; onChange: (v: View) => void }) {
  const [docs, setDocs] = useState<SentDocument[] | null>(null);
  const [id, setId] = useState(c.document_id ?? "");
  const [action, setAction] = useState<"unlock" | "correct">("unlock");
  const [days, setDays] = useState("7");
  const [type, setType] = useState("");
  const [date, setDate] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  useEffect(() => { sentDocuments(c).then(setDocs).catch((e) => setErr((e as Error).message)); }, [c]);

  const d = docs?.find((x) => x.id === id);
  // The same rule as the database, so the button says what will happen.
  const alone = view.can_approve_document && c.document_id !== null && c.document_id === id && !c.documents.some((r) => r.maker === "the client");
  const verified = d?.sent_for.some((s) => s.status === "verified");
  const ready = d && reason.trim().length >= 10 && (action === "unlock" ? Number(days) >= 1 && Number(days) <= 30 : type || date);
  if (docs?.length === 0) return <div className="confirm"><p>This client has no document with a bank.</p><div className="actions"><button type="button" className="ghost" onClick={onCancel}>Close</button></div></div>;
  return (
    <div className="confirm">
      <p className="consequence">Unlock or correct a document</p>
      {!docs ? !err && <p className="hint" role="status">Reading what the client sent…</p> : <>
        <label htmlFor={`dd-${c.id}`}>Document</label>
        <select id={`dd-${c.id}`} value={d ? id : ""} onChange={(e) => setId(e.target.value)}>
          <option value="">Choose…</option>
          {docs.map((x) => <option key={x.id} value={x.id}>{x.file_name} ({DOC_TYPE[x.doc_type as DocType] ?? x.doc_type}{x.doc_date ? `, ${day(x.doc_date)}` : ""})</option>)}
        </select>
        {d && d.sent_for.length > 0 && <p className="hint">{atBank(d)}.</p>}
        <label htmlFor={`da-${c.id}`}>What to do</label>
        <select id={`da-${c.id}`} value={action} onChange={(e) => setAction(e.target.value as "unlock" | "correct")}>
          <option value="unlock">Unlock it, so the client can send the right one</option><option value="correct">Correct its type or date</option>
        </select>
        {action === "unlock" ? <>
          {verified && <p className="consequence" role="note">The bank has already verified this one, so a new file can't take its place there. Unlocking only lets the client remove it here.</p>}
          <label htmlFor={`dn-${c.id}`}>For how many days</label>
          <input id={`dn-${c.id}`} type="number" inputMode="numeric" min={1} max={30} value={days} onChange={(e) => setDays(e.target.value)} />
          <p className="hint">Then it locks again by itself. The old file is always kept.</p>
        </> : <div className="two">
          <div className="fld"><label htmlFor={`dt-${c.id}`}>Right type</label>
            <select id={`dt-${c.id}`} value={type} onChange={(e) => setType(e.target.value)}><option value="">No change</option>{Object.entries(DOC_TYPE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
          <div className="fld"><label htmlFor={`do-${c.id}`}>Right date</label><input id={`do-${c.id}`} type="date" max={view.today} value={date} onChange={(e) => setDate(e.target.value)} /></div>
        </div>}
        <label htmlFor={`dr-${c.id}`}>Why (kept on record; the client does not see it)</label>
        <textarea id={`dr-${c.id}`} rows={2} maxLength={2000} value={reason} onChange={(e) => setReason(e.target.value)} />
        {d && <p className="hint">{alone ? "The client asked for this in the app, so your decision is enough. The client is told." : "A second admin must approve this. The client is told once they do."}</p>}
      </>}
      {err && <p className="err" role="alert">{err}</p>}
      <div className="actions">
        <button type="button" className="ghost" disabled={busy} onClick={onCancel}>Cancel</button>
        <button type="button" className="primary" disabled={busy || !ready} onClick={async () => {
          setBusy(true); setErr("");
          try { onChange(await askDocument(c, { document_id: id, action, reason: reason.trim(), ...(action === "unlock" ? { days: Number(days) } : { doc_type: type, doc_date: date }) })); onCancel(); }
          catch (e) { setErr((e as Error).message); setBusy(false); }
        }}>{busy ? "Saving…" : alone ? (action === "unlock" ? "Unlock it" : "Correct it") : "Ask a second admin"}</button>
      </div>
    </div>
  );
}
