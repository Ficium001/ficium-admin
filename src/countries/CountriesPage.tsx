/**
 * Countries: what banks and borrowers in each country read for the yearly cost of a loan
 * ("APR"), the sentence that explains it, and how it is worked out. A change is four-eyes and
 * applies to offers made or improved after it; existing offers keep theirs. Opening a country
 * for bidding is not done here: it needs local legal review first.
 */
import { useEffect, useState } from "react";
import { claims } from "../auth/client";
import ChangeTable from "../shared/ChangeTable";
import Decisions from "../shared/Decisions";
import { ask, loadCountries, type ChangeRequest, type Country } from "../institutions/api";
import { Pending } from "../institutions/InstitutionsPage";

const METHOD = { nominal: "Monthly cost × 12", effective: "Monthly cost, compounded" } as const;
/** The example a person can check: 1 % a month, no fees. */
const EXAMPLE = { nominal: "1% a month shows as 12%", effective: "1% a month shows as 12.68%" } as const;

export default function CountriesPage() {
  const [view, setView] = useState<{ countries: Country[]; requests: ChangeRequest[] } | null>(null);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const me = claims()?.email?.toLowerCase() ?? "";
  const refresh = () => loadCountries().then((v) => { setView(v); setError(""); }).catch((e) => setError(e.message));
  useEffect(() => { refresh(); }, []);

  if (error && !view) return <main className="shell"><p className="fatal" role="alert">{error}</p></main>;
  if (!view) return <main className="shell"><p className="muted">Loading countries…</p></main>;
  const pending = view.requests.filter((r) => r.status === "pending");
  const decided = view.requests.filter((r) => r.status !== "pending").slice(0, 30);
  const nameOf = (code: string) => view.countries.find((c) => c.country === code)?.name ?? code;

  return (
    <main className="shell">
      <header className="top"><h1>Countries</h1><p className="who">Signed in as {me}</p></header>
      <p className="lead muted">What banks and borrowers read for the yearly cost of a loan. A change needs a second admin.</p>
      {error && <p className="err" role="alert">{error}</p>}
      {pending.length > 0 && (
        <section className="history">
          <h2>Waiting for a second approver</h2>
          <ul className="board">{pending.map((r) =>
            <Pending key={r.id} r={{ ...r, target_label: nameOf(r.target_label) }} mine={r.maker_email.toLowerCase() === me} onDone={refresh} />)}</ul>
        </section>
      )}
      <section className="history">
        <h2>All countries</h2>
        <ul className="board">{view.countries.map((c) => (
          <li key={c.country} className={`breaker ${c.status === "live" ? "on" : "off"}`}>
            <div className="text">
              <h2>{c.name}</h2>
              <p>{c.status === "live" ? "Open for bidding" : "Closed until legal review"} · {c.currency}</p>
              <p><strong>{c.apr_label}</strong>{c.apr_note && `: ${c.apr_note}`}</p>
              <p className="hint">{METHOD[c.apr_method]} ({EXAMPLE[c.apr_method]})</p>
            </div>
            {pending.some((r) => r.target_key === `market:${c.country}`) ? <p className="hint">Change waiting</p>
              : editing === c.country ? <CountryForm c={c} onCancel={() => setEditing(null)} onDone={() => { setEditing(null); refresh(); }} />
              : <div className="actions left"><button className="ghost" onClick={() => setEditing(c.country)}>Change wording</button></div>}
          </li>))}</ul>
      </section>
      <section className="history">
        <h2>Decisions</h2>
        <Decisions empty="None yet. Every request and decision is logged with who made it and why."
          items={decided.map((r) => ({
            id: r.id, title: nameOf(r.target_label), when: r.decided_at, note: r.decision_note ?? r.reason,
            outcome: `${r.status}${r.checker_email ? ` by ${r.checker_email}` : ""} (asked by ${r.maker_email})`,
            body: <ChangeTable r={r} decided />,
          }))} />
      </section>
    </main>
  );
}

export function CountryForm({ c, onCancel, onDone }: { c: Country; onCancel: () => void; onDone: () => void }) {
  const [label, setLabel] = useState(c.apr_label);
  const [note, setNote] = useState(c.apr_note);
  const [method, setMethod] = useState(c.apr_method);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const id = (k: string) => `${k}-${c.country}`;
  const changed = label.trim() !== c.apr_label || note.trim() !== c.apr_note || method !== c.apr_method;
  const ok = changed && label.trim().length >= 2 && reason.trim().length >= 10;
  return (
    <form className="confirm" onSubmit={async (e) => {
      e.preventDefault(); if (!ok) return; setBusy(true); setErr("");
      try {
        await ask({ op: "market.set", country: c.country, apr_label: label.trim(), apr_note: note.trim(), apr_method: method, reason: reason.trim() });
        onDone();
      } catch (x) { setErr((x as Error).message); setBusy(false); }
    }}>
      <label htmlFor={id("label")}>Name clients see</label>
      <input type="text" id={id("label")} maxLength={30} value={label} onChange={(e) => setLabel(e.target.value)} />
      <label htmlFor={id("note")}>Explanation (optional)</label>
      <textarea id={id("note")} rows={2} maxLength={300} value={note} onChange={(e) => setNote(e.target.value.replace(/\s*\n\s*/g, " "))} />
      <label htmlFor={id("method")}>Worked out as</label>
      <select id={id("method")} value={method} onChange={(e) => setMethod(e.target.value as Country["apr_method"])}>
        {(["nominal", "effective"] as const).map((m) => <option key={m} value={m}>{METHOD[m]}</option>)}
      </select>
      <p className="hint">{EXAMPLE[method]}.</p>
      <p className="hint">Clients will read: <strong>{label.trim() || "…"}, fees included</strong>{note.trim() && `. ${note.trim()}`}</p>
      {method !== c.apr_method && Number(c.live_offers) > 0 && (
        <p className="hint">{String(c.live_offers)} live offer{Number(c.live_offers) === 1 ? " keeps its" : "s keep their"} current figure, so clients may compare offers worked out in two ways until those end.</p>
      )}
      <label htmlFor={id("reason")}>Why?</label>
      <textarea id={id("reason")} rows={2} maxLength={500} placeholder="Legal advice, regulation or date" value={reason} onChange={(e) => setReason(e.target.value)} />
      {err && <p className="err" role="alert">{err}</p>}
      <div className="actions">
        <button type="button" className="ghost" disabled={busy} onClick={onCancel}>Cancel</button>
        <button type="submit" className="primary" disabled={!ok || busy}>{busy ? "Sending…" : "Send for approval"}</button>
      </div>
    </form>
  );
}
