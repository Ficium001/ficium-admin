/**
 * Required documents: what every bank (or every bank of a type) must hold, approved and in
 * date, before it can bid. Changing the list is four-eyes (doc_type.set): it moves every
 * affected bank's ability to bid. Types are retired, never deleted.
 */
import { useState } from "react";
import List from "../ui/List";
import { WaitingNote } from "../ui/Page";
import { askDocType, type DocType, type DocTypeDraft, type DocTypesView } from "./api";

const TYPE_LABEL: Record<string, string> = {
  commercial_bank: "Commercial banks", fintech: "Fintechs", micro_credit: "Micro-credit", leasing: "Leasing",
  insurance: "Insurance", cooperative: "Cooperatives", other: "Other",
};
const TYPES = Object.keys(TYPE_LABEL);
export const appliesText = (a: string[] | null) => (a && a.length ? a.map((t) => TYPE_LABEL[t] ?? t).join(", ") : "Every bank");
/** A code from a name: "Board resolution (2026)" -> "board_resolution_2026". */
export const codeFrom = (label: string) =>
  label.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").replace(/^[^a-z]+/, "").slice(0, 41);
const countriesFrom = (s: string) => [...new Set(s.toUpperCase().split(/[^A-Z]+/).filter(Boolean))].sort();
export const CODE = /^[a-z][a-z0-9_]{2,40}$/;

export default function DocTypes({ view, onChange }: { view: DocTypesView; onChange: () => void }) {
  const [adding, setAdding] = useState(false);
  const waiting = (code: string) => view.requests.find((r) => r.status === "pending" && r.target_key === code);
  const taken = view.doc_types.map((t) => t.code);
  return (
    <div className="stack">
      {adding ? <TypeForm t={null} taken={taken} onCancel={() => setAdding(false)} onDone={() => { setAdding(false); onChange(); }} />
        : <div className="actions left"><button className="primary" onClick={() => setAdding(true)}>Add a document type</button></div>}
      <List id="doc-types" label="Required documents" items={view.doc_types} rowKey={(t) => t.id} empty="No document types yet."
        search={(t) => `${t.label} ${t.code} ${t.description ?? ""}`} searchHint="Search documents"
        filters={[
          { key: "need", label: "Required", options: [{ value: "yes", label: "Required to bid" }, { value: "no", label: "Optional" }], test: (t, v) => t.is_mandatory === (v === "yes") },
          { key: "state", label: "State", options: [{ value: "used", label: "In use" }, { value: "retired", label: "Retired" }], test: (t, v) => !!t.retired_at === (v === "retired") },
        ]}
        tone={(t) => (t.retired_at ? "muted" : undefined)}
        columns={[
          { key: "label", label: "Document", sort: (t) => t.label, cell: (t) => <><strong>{t.label}</strong>{t.retired_at && <span className="tag">Retired</span>}<span className="sub">{t.description || t.code}</span></> },
          { key: "need", label: "Required to bid", sort: (t) => (t.is_mandatory ? 1 : 0), cell: (t) => (t.is_mandatory ? "Yes" : "Optional") },
          { key: "who", label: "Applies to", sort: (t) => appliesText(t.applies_to), cell: (t) => <>{appliesText(t.applies_to)}<span className="sub">{t.countries?.join(", ") ?? "Every country"}</span></> },
          { key: "n", label: "Uploaded", num: true, sort: (t) => Number(t.documents), cell: (t) => String(t.documents) },
        ]}
        expand={(t, close) => { const w = waiting(t.code); return w ? <WaitingNote id={w.id} />
          : <TypeForm t={t} taken={taken} onCancel={close} onDone={() => { close(); onChange(); }} />; }} />
    </div>
  );
}

export function TypeForm({ t, taken, onCancel, onDone }:
  { t: DocType | null; taken: string[]; onCancel: () => void; onDone: () => void }) {
  const [d, setD] = useState<DocTypeDraft>(t ? {
    code: t.code, label: t.label, description: t.description ?? "", is_mandatory: t.is_mandatory,
    applies_to: t.applies_to, countries: t.countries ?? null, sort_order: t.sort_order, retired: !!t.retired_at,
  } : { code: "", label: "", description: "", is_mandatory: true, applies_to: null, countries: null, sort_order: 10, retired: false });
  const [codeTouched, setCodeTouched] = useState(false);
  const [where, setWhere] = useState(t?.countries?.join(", ") ?? "");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const set = <K extends keyof DocTypeDraft>(k: K, v: DocTypeDraft[K]) => setD((x) => ({ ...x, [k]: v }));
  const code = t ? t.code : (codeTouched ? d.code : codeFrom(d.label));
  const codeProblem = t ? null : !CODE.test(code) ? "3-41 lower-case letters, digits or _, starting with a letter"
    : taken.includes(code) ? "That code is already used" : null;
  const countries = countriesFrom(where), whereOk = countries.every((c) => c.length === 2);
  const every = d.applies_to === null;
  const ok = whereOk && d.label.trim().length >= 2 && !codeProblem && reason.trim().length >= 10
    && (every || (d.applies_to?.length ?? 0) > 0) && d.description.length <= 500;
  const toggle = (type: string) => set("applies_to",
    (d.applies_to ?? []).includes(type) ? (d.applies_to ?? []).filter((x) => x !== type) : [...(d.applies_to ?? []), type]);

  return (
    <form className="confirm" onSubmit={async (e) => {
      e.preventDefault(); if (!ok) return; setBusy(true); setErr("");
      try { await askDocType({ ...d, countries: countries.length ? countries : null, code, label: d.label.trim(), description: d.description.trim() }, reason.trim()); onDone(); }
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
      <label htmlFor="dt-where">Countries (empty: every country)</label>
      <input id="dt-where" maxLength={400} placeholder="KE, UG" value={where} onChange={(e) => setWhere(e.target.value)} />
      {!whereOk && <p className="err">Use 2-letter codes, such as KE, UG</p>}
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
