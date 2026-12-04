/**
 * Required documents: what every bank (or every bank of a type) must hold, approved and in
 * date, before it can bid. Changing the list is four-eyes (doc_type.set): it moves every
 * affected bank's ability to bid. Types are retired, never deleted.
 */
import { useEffect, useState } from "react";
import ChangeTable from "../shared/ChangeTable";
import Decisions from "../shared/Decisions";
import {
  loadDocTypes, askDocType, approveDocType, rejectDocType, withdrawDocType,
  type DocType, type DocTypeDraft, type DocTypeRequest, type DocTypesView,
} from "./api";

export const TYPE_LABEL: Record<string, string> = {
  commercial_bank: "Commercial banks", fintech: "Fintechs", micro_credit: "Micro-credit", leasing: "Leasing",
  insurance: "Insurance", cooperative: "Cooperatives", other: "Other",
};
const TYPES = Object.keys(TYPE_LABEL);
const fmt = (iso: string) => new Date(iso).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" });
export const appliesText = (a: string[] | null) => (a && a.length ? a.map((t) => TYPE_LABEL[t] ?? t).join(", ") : "Every bank");
/** A code from a name: "Board resolution (2026)" -> "board_resolution_2026". */
export const codeFrom = (label: string) =>
  label.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").replace(/^[^a-z]+/, "").slice(0, 41);
export const CODE = /^[a-z][a-z0-9_]{2,40}$/;

export default function DocTypes({ me }: { me: string }) {
  const [view, setView] = useState<DocTypesView | null>(null);
  const [err, setErr] = useState("");
  const [editing, setEditing] = useState<DocType | "new" | null>(null);
  const refresh = () => loadDocTypes().then((v) => { setView(v); setErr(""); }).catch((e) => setErr(e.message));
  useEffect(() => { refresh(); }, []);

  if (err && !view) return <p className="err" role="alert">{err}</p>;
  if (!view) return <p className="muted">Loading required documents…</p>;
  const pending = view.requests.filter((r) => r.status === "pending");
  const decided = view.requests.filter((r) => r.status !== "pending").slice(0, 30);
  const waiting = (code: string) => pending.some((r) => r.target_key === code);

  return (
    <>
      <p className="lead muted">What a bank must hold, approved and in date, before it can bid. A change needs a second admin.</p>
      {pending.length > 0 && <ul className="board">{pending.map((r) =>
        <PendingType key={r.id} r={r} mine={r.maker_email.toLowerCase() === me} onDone={refresh} />)}</ul>}
      <table className="table">
        <thead><tr><th>Document</th><th>Required to bid</th><th>Applies to</th><th>Uploaded</th><th /></tr></thead>
        <tbody>{view.doc_types.map((t) => (
          <tr key={t.id} className={t.retired_at ? "muted" : ""}>
            <td><strong>{t.label}</strong>{t.retired_at && <span className="tag">Retired</span>}
              <div className="hint">{t.code}{t.description ? ` · ${t.description}` : ""}</div></td>
            <td>{t.is_mandatory ? "Yes" : "Optional"}</td>
            <td>{appliesText(t.applies_to)}</td>
            <td>{String(t.documents)}</td>
            <td>{waiting(t.code) ? <span className="hint">Change waiting</span>
              : <button className="ghost" onClick={() => setEditing(t)}>Change</button>}</td>
          </tr>))}</tbody>
      </table>
      {editing ? <TypeForm t={editing === "new" ? null : editing} taken={view.doc_types.map((t) => t.code)}
        onCancel={() => setEditing(null)} onDone={() => { setEditing(null); refresh(); }} />
        : <div className="actions left"><button className="ghost" onClick={() => setEditing("new")}>Add a document type</button></div>}
      <h3>Decisions</h3>
      <Decisions empty="None yet."
        items={decided.map((r) => ({
          id: r.id, title: r.target_label, when: r.decided_at, note: r.decision_note ?? r.reason,
          outcome: `${r.status}${r.checker_email ? ` by ${r.checker_email}` : ""} (asked by ${r.maker_email})`,
          body: <ChangeTable r={r} decided />,
        }))} />
    </>
  );
}

export function TypeForm({ t, taken, onCancel, onDone }:
  { t: DocType | null; taken: string[]; onCancel: () => void; onDone: () => void }) {
  const [d, setD] = useState<DocTypeDraft>(t ? {
    code: t.code, label: t.label, description: t.description ?? "", is_mandatory: t.is_mandatory,
    applies_to: t.applies_to, sort_order: t.sort_order, retired: !!t.retired_at,
  } : { code: "", label: "", description: "", is_mandatory: true, applies_to: null, sort_order: 10, retired: false });
  const [codeTouched, setCodeTouched] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const set = <K extends keyof DocTypeDraft>(k: K, v: DocTypeDraft[K]) => setD((x) => ({ ...x, [k]: v }));
  const code = t ? t.code : (codeTouched ? d.code : codeFrom(d.label));
  const codeProblem = t ? null : !CODE.test(code) ? "3-41 lower-case letters, digits or _, starting with a letter"
    : taken.includes(code) ? "That code is already used" : null;
  const every = d.applies_to === null;
  const ok = d.label.trim().length >= 2 && !codeProblem && reason.trim().length >= 10
    && (every || (d.applies_to?.length ?? 0) > 0) && d.description.length <= 500;
  const toggle = (type: string) => set("applies_to",
    (d.applies_to ?? []).includes(type) ? (d.applies_to ?? []).filter((x) => x !== type) : [...(d.applies_to ?? []), type]);

  return (
    <form className="confirm" onSubmit={async (e) => {
      e.preventDefault(); if (!ok) return; setBusy(true); setErr("");
      try { await askDocType({ ...d, code, label: d.label.trim(), description: d.description.trim() }, reason.trim()); onDone(); }
      catch (x) { setErr((x as Error).message); setBusy(false); }
    }}>
      <h3>{t ? `Change “${t.label}”` : "Add a document type"}</h3>
      <label htmlFor="dt-label">Name banks see</label>
      <input id="dt-label" maxLength={120} value={d.label} onChange={(e) => set("label", e.target.value)} />
      {!t && <>
        <label htmlFor="dt-code">Code (cannot change later)</label>
        <input id="dt-code" maxLength={41} value={code} onChange={(e) => { setCodeTouched(true); set("code", e.target.value.trim()); }} />
        {codeProblem && d.label && <p className="err">{codeProblem}</p>}
      </>}
      <label htmlFor="dt-desc">Description (optional; banks see it)</label>
      <textarea id="dt-desc" rows={2} maxLength={500} value={d.description} onChange={(e) => set("description", e.target.value)} />
      <label className="check"><input type="checkbox" checked={d.is_mandatory} onChange={(e) => set("is_mandatory", e.target.checked)} />
        Required to bid</label>
      <fieldset className="admins">
        <legend>Applies to</legend>
        <label className="check"><input type="checkbox" checked={every} onChange={(e) => set("applies_to", e.target.checked ? null : [])} />
          Every bank</label>
        {!every && TYPES.map((type) => (
          <label key={type} className="check"><input type="checkbox" checked={(d.applies_to ?? []).includes(type)} onChange={() => toggle(type)} />
            {TYPE_LABEL[type]}</label>))}
      </fieldset>
      <label htmlFor="dt-order">Order in the list</label>
      <input id="dt-order" type="number" min={0} max={1000} value={d.sort_order} onChange={(e) => set("sort_order", Number(e.target.value))} />
      {t && <label className="check"><input type="checkbox" checked={d.retired} onChange={(e) => set("retired", e.target.checked)} />
        Retired: no longer required or offered to banks (documents already uploaded are kept)</label>}
      <label htmlFor="dt-reason">Why?</label>
      <textarea id="dt-reason" rows={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
      <p className="hint">A second admin must approve this. Banks that lack a newly required document cannot bid until it is approved.</p>
      {err && <p className="err" role="alert">{err}</p>}
      <div className="actions">
        <button type="button" className="ghost" disabled={busy} onClick={onCancel}>Cancel</button>
        <button type="submit" className="primary" disabled={!ok || busy}>{busy ? "Sending…" : "Send for approval"}</button>
      </div>
    </form>
  );
}

function PendingType({ r, mine, onDone }: { r: DocTypeRequest; mine: boolean; onDone: () => void }) {
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true); setErr("");
    try { await fn(); onDone(); } catch (e) { setErr((e as Error).message); setBusy(false); }
  };
  return (
    <li className="breaker on">
      <div className="text">
        <h2>Document: {r.target_label}</h2>
        <p>Asked by {r.maker_email} · {fmt(r.created_at)}</p>
        <p className="reason">“{r.reason}”</p>
        <ChangeTable r={r} />
      </div>
      <div className="confirm">
        {mine ? <p className="hint">You asked for this, so someone else must approve it.</p> : <>
          <label htmlFor={`dn-${r.id}`}>Note (required to reject)</label>
          <textarea id={`dn-${r.id}`} rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
        </>}
        {err && <p className="err" role="alert">{err}</p>}
        <div className="actions">
          {mine ? <button className="ghost" disabled={busy} onClick={() => run(() => withdrawDocType(r))}>Withdraw</button> : <>
            <button className="ghost" disabled={busy || note.trim().length < 10} onClick={() => run(() => rejectDocType(r, note.trim()))}>Reject</button>
            <button className="primary" disabled={busy} onClick={() => run(() => approveDocType(r, note.trim()))}>{busy ? "Working…" : "Approve and apply"}</button>
          </>}
        </div>
      </div>
    </li>
  );
}
