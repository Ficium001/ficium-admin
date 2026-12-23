import { useEffect, useState } from "react";
import History from "../shared/History";
import { useLoad } from "../shared/useLoad";
import List, { optionsFrom } from "../ui/List";
import Page, { Pending, WaitingNote, useTab } from "../ui/Page";
import ChangeTable from "../shared/ChangeTable";
import DocTypes from "./DocTypes";
import StaffUpload from "./StaffUpload";
import {
  loadOverview, loadDocTypes, loadDocuments, downloadLink, reviewDocument, askWaiver, type Bank, type Doc, type DocTypesView, type Overview,
} from "./api";

const fmt = (iso: string) => new Date(iso).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" });
const day = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { dateStyle: "medium" });
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const DOC_TONE: Record<Doc["status"], string> = { pending: "warn", approved: "ok", rejected: "danger", expired: "danger" };
const MAX_DAYS = 180;
const isoDate = (d: Date) => d.toISOString().slice(0, 10);
const waived = (b: Bank) => !!b.waived_until && !b.waiver_revoked_at && new Date(b.waived_until) > new Date();

/** Compliance: whether each bank may bid and why, the documents every bank must hold, and what was decided. */
export default function CompliancePage() {
  const tab = useTab("compliance");
  const { data, error, reload } = useLoad(async () => {
    const [banks, types] = await Promise.all([loadOverview(), loadDocTypes()]);
    return { banks, types };
  });
  if (!data) return <Pending id="compliance" error={error} retry={reload} />;
  return (
    <Page id="compliance" tab={tab}>
      {tab === "banks" && <Banks data={data.banks} onChange={reload} />}
      {tab === "documents" && <DocTypes view={data.types} onChange={reload} />}
      {tab === "history" && <Decided banks={data.banks} types={data.types} />}
    </Page>
  );
}

function Banks({ data, onChange }: { data: Overview; onChange: () => void }) {
  const [notice, setNotice] = useState("");
  const blocked = data.overview.filter((b) => !b.can_bid).length;
  const waiting = (b: Bank) => data.requests.some((r) => r.status === "pending" && r.institution_id === b.institution_id);
  return (
    <>
      {notice && <p className="status ok" role="status">{notice}</p>}
      {data.overview.length > 0 && <p className={`status ${blocked ? "warn" : "ok"}`} role="status"><strong>{blocked ? `${blocked} bank${blocked > 1 ? "s" : ""} cannot bid.` : "Every bank can bid."}</strong></p>}
      <List id="compliance" label="Banks" items={data.overview} rowKey={(b) => b.institution_id} empty="No banks yet." initialSort={{ key: "name", dir: "asc" }}
        search={(b) => `${b.name} ${b.missing_docs.join(" ")}`} searchHint="Search by bank or missing document"
        filters={[
          { key: "bid", label: "Bidding", options: [{ value: "yes", label: "Can bid" }, { value: "no", label: "Cannot bid" }, { value: "waiver", label: "On a waiver" }], test: (b, v) => (v === "waiver" ? waived(b) : b.can_bid === (v === "yes")) },
          { key: "review", label: "Documents", options: [{ value: "review", label: "To review" }, { value: "missing", label: "Missing" }], test: (b, v) => (v === "review" ? b.docs_pending > 0 : b.missing_docs.length > 0) },
        ]}
        columns={[
          { key: "name", label: "Bank", sort: (b) => b.name, cell: (b) => <strong>{b.name}</strong> },
          { key: "bid", label: "Bidding", sort: (b) => (b.can_bid ? 1 : 0), cell: (b) => <span className={`pill ${b.can_bid ? "ok" : "danger"}`}>{b.can_bid ? "Can bid" : "Cannot bid"}</span> },
          { key: "review", label: "To review", num: true, sort: (b) => b.docs_pending, cell: (b) => b.docs_pending },
          { key: "missing", label: "Missing", sort: (b) => b.missing_docs.length, cell: (b) => (b.missing_docs.length === 0 ? "None" : b.missing_docs.length > 2 ? `${b.missing_docs.length} documents` : b.missing_docs.join(", ")) },
          { key: "waiver", label: "Waiver", sort: (b) => (waived(b) ? b.waived_until : null), cell: (b) => (waived(b) ? `Until ${day(b.waived_until!)}` : waiting(b) ? "Waiting for approval" : "—") },
        ]}
        expand={(b) => <BankDetail bank={b} hasPending={waiting(b)} onChange={onChange} onNotice={setNotice} />} />
    </>
  );
}

function Decided({ banks, types }: { banks: Overview; types: DocTypesView }) {
  const done = <T extends { status: string }>(l: T[]) => l.filter((r) => r.status !== "pending");
  return <History id="compliance-history" items={[
    ...done(banks.requests).map((r) => ({ id: r.id, title: `${r.institution_name}: ${r.action === "grant" ? `waiver until ${day(r.waived_until!)}` : "revoke the waiver"}`,
      outcome: r.status, by: r.checker_email, asked: r.maker_email, when: r.decided_at, reason: r.reason, note: r.decision_note })),
    ...done(types.requests).map((r) => ({ id: r.id, title: `Required document: ${r.target_label}`,
      outcome: r.status, by: r.checker_email, asked: r.maker_email, when: r.decided_at, reason: r.reason, note: r.decision_note, body: <ChangeTable r={r} decided /> })),
  ]} />;
}

function BankDetail({ bank, hasPending, onChange, onNotice }:
  { bank: Bank; hasPending: boolean; onChange: () => void; onNotice: (msg: string) => void }) {
  const [docs, setDocs] = useState<Doc[] | null>(null);
  const [err, setErr] = useState("");
  const reload = () => loadDocuments(bank.institution_id).then(setDocs).catch((e) => setErr(e.message));
  useEffect(() => { reload(); }, [bank.institution_id]);

  const waiverActive = !!bank.waived_until && !bank.waiver_revoked_at && new Date(bank.waived_until) > new Date();
  return (
    <div className="stack">
      {bank.missing_docs.length > 0 && <p className="consequence">Missing or not approved: {bank.missing_docs.join(", ")}</p>}
      {err && <p className="err" role="alert">{err}</p>}
      {!docs ? <p className="muted">Loading documents…</p> : (
        <List id="bank-docs" label="Documents" items={docs} rowKey={(d) => d.id} empty="No documents uploaded." initialSort={{ key: "uploaded", dir: "desc" }}
          search={(d) => `${d.doc_type_label} ${d.file_name}`} searchHint="Search documents"
          filters={[{ key: "status", label: "Status", options: optionsFrom(docs, (d) => d.status, cap), test: (d, v) => d.status === v }]}
          columns={[
            { key: "doc", label: "Document", sort: (d) => d.doc_type_label, cell: (d) => <><strong>{d.doc_type_label}</strong>{d.is_mandatory && <span className="tag">Required</span>}<span className="sub">{d.file_name}</span></> },
            { key: "status", label: "Status", sort: (d) => d.status, cell: (d) => <span className={`pill ${DOC_TONE[d.status]}`}>{cap(d.status)}</span> },
            { key: "expires", label: "Expires", sort: (d) => d.expiry_date, cell: (d) => (d.expiry_date ? day(d.expiry_date) : "—") },
            { key: "uploaded", label: "Uploaded", sort: (d) => d.uploaded_at, cell: (d) => fmt(d.uploaded_at) },
          ]}
          expand={(d, close) => <DocRow d={d} onDone={() => { close(); reload(); onChange(); }} />} />
      )}
      <StaffUpload institutionId={bank.institution_id} institutionType={bank.institution_type} bankName={bank.name}
        onDone={(msg) => { onNotice(msg); reload(); onChange(); }} />
      {hasPending
        ? <WaitingNote>A waiver request for this bank is waiting for a second admin.</WaitingNote>
        : <WaiverAsk bank={bank} revoke={waiverActive} onDone={onChange} />}
    </div>
  );
}

function DocRow({ d, onDone }: { d: Doc; onDone: () => void }) {
  const [mode, setMode] = useState<"none" | "approve" | "reject">("none");
  const [reason, setReason] = useState("");
  const [expiry, setExpiry] = useState(d.expiry_date ?? "");
  const [link, setLink] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  const open = async () => {
    setErr("");
    try { setLink((await downloadLink(d.id)).url); } catch (e) { setErr((e as Error).message); }
  };
  const save = async () => {
    setBusy(true); setErr("");
    try { await reviewDocument(d, mode as "approve" | "reject", reason.trim(), expiry); onDone(); }
    catch (e) { setErr((e as Error).message); setBusy(false); }
  };
  return (
    <div className="stack">
      {d.rejection_reason && <p>Rejected: “{d.rejection_reason}”</p>}
      <div className="actions left">
        {link ? <a className="ghost" href={link} target="_blank" rel="noopener noreferrer">Open the file (link lasts 5 minutes)</a>
              : <button className="ghost" onClick={open}>Get the file</button>}
        {d.status === "pending" && mode === "none" && <>
          <button className="ghost destructive-ghost" onClick={() => setMode("reject")}>Reject</button>
          <button className="primary" onClick={() => setMode("approve")}>Approve</button>
        </>}
      </div>
      {mode !== "none" && (
        <form className="confirm" onSubmit={(e) => { e.preventDefault(); save(); }}>
          {mode === "approve" ? <>
            <label htmlFor={`e-${d.id}`}>Valid until (optional)</label>
            <input id={`e-${d.id}`} type="date" value={expiry} min={isoDate(new Date())} onChange={(e) => setExpiry(e.target.value)} />
          </> : <>
            <label htmlFor={`r-${d.id}`}>What is wrong with it? The bank sees this.</label>
            <textarea id={`r-${d.id}`} rows={2} maxLength={500} value={reason} autoFocus onChange={(e) => setReason(e.target.value)} />
          </>}
          {err && <p className="err" role="alert">{err}</p>}
          <div className="actions">
            <button type="button" className="ghost" disabled={busy} onClick={() => setMode("none")}>Cancel</button>
            <button type="submit" className={mode === "approve" ? "primary" : "primary destructive"}
              disabled={busy || (mode === "reject" && reason.trim().length < 5)}>
              {busy ? "Saving…" : mode === "approve" ? "Approve document" : "Reject document"}
            </button>
          </div>
        </form>
      )}
      {mode === "none" && err && <p className="err" role="alert">{err}</p>}
    </div>
  );
}

function WaiverAsk({ bank, revoke, onDone }: { bank: Bank; revoke: boolean; onDone: () => void }) {
  const [openForm, setOpenForm] = useState(false);
  const [until, setUntil] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const max = new Date(Date.now() + MAX_DAYS * 86_400_000);
  const ok = reason.trim().length >= 10 && (revoke || !!until);

  if (!openForm) return (
    <div className="actions left">
      <button className="ghost" onClick={() => setOpenForm(true)}>{revoke ? "Ask to revoke the waiver" : "Ask for a waiver"}</button>
    </div>
  );
  return (
    <form className="confirm" onSubmit={async (e) => {
      e.preventDefault(); if (!ok) return; setBusy(true); setErr("");
      try {
        await askWaiver(bank, revoke ? "revoke" : "grant", reason.trim(), revoke ? undefined : new Date(`${until}T23:59:59Z`).toISOString());
        onDone();
      } catch (x) { setErr((x as Error).message); setBusy(false); }
    }}>
      {!revoke && <p className="consequence">While a waiver is active, {bank.name} can bid without its required documents approved.</p>}
      {!revoke && <>
        <label htmlFor={`u-${bank.institution_id}`}>Waive until (at most {MAX_DAYS} days)</label>
        <input id={`u-${bank.institution_id}`} type="date" required value={until}
          min={isoDate(new Date(Date.now() + 86_400_000))} max={isoDate(max)} onChange={(e) => setUntil(e.target.value)} />
      </>}
      <label htmlFor={`w-${bank.institution_id}`}>Why?</label>
      <textarea id={`w-${bank.institution_id}`} rows={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
      <p className="hint">A second admin must approve this before it takes effect.</p>
      {err && <p className="err" role="alert">{err}</p>}
      <div className="actions">
        <button type="button" className="ghost" disabled={busy} onClick={() => setOpenForm(false)}>Cancel</button>
        <button type="submit" className="primary" disabled={!ok || busy}>{busy ? "Sending…" : "Send for approval"}</button>
      </div>
    </form>
  );
}
