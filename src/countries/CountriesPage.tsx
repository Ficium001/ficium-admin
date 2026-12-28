/**
 * Countries: what banks and borrowers in each country read for the yearly cost of a loan
 * ("APR"), the sentence that explains it, and how it is worked out. A change is four-eyes and
 * applies to offers made or improved after it; existing offers keep theirs.
 * Public holidays have a tab of their own (PublicHolidays.tsx). Opening a country
 * for bidding is not done here: it needs local legal review first.
 */
import { useState } from "react";
import ChangeTable from "../shared/ChangeTable";
import History from "../shared/History";
import { useLoad } from "../shared/useLoad";
import { PublicHolidays } from "./PublicHolidays";
import { ask, loadCountries, type Country } from "../institutions/api";
import List from "../ui/List";
import Page, { Pending, WaitingNote, useTab } from "../ui/Page";

const METHOD = { nominal: "Monthly cost × 12", effective: "Monthly cost, compounded" } as const;
/** The example a person can check: 1 % a month, no fees. */
const EXAMPLE = { nominal: "1% a month shows as 12%", effective: "1% a month shows as 12.68%" } as const;

export default function CountriesPage() {
  const tab = useTab("countries");
  const { data: view, error, reload } = useLoad(loadCountries);
  if (!view) return <Pending id="countries" error={error} retry={reload} />;
  const waiting = (c: Country) => view.requests.find((r) => r.status === "pending" && r.target_key === `market:${c.country}`);
  const nameOf = (code: string) => view.countries.find((c) => c.country === code)?.name ?? code;
  return (
    <Page id="countries" tab={tab}>
      {tab === "list" && <List id="countries" label="Countries" items={view.countries} rowKey={(c) => c.country} empty="No countries set up."
        search={(c) => `${c.name} ${c.country} ${c.currency} ${c.apr_label}`} searchHint="Search by country or currency"
        filters={[{ key: "status", label: "Bidding", options: [{ value: "live", label: "Open" }, { value: "draft", label: "Closed until legal review" }], test: (c, v) => c.status === v }]}
        columns={[
          { key: "name", label: "Country", sort: (c) => c.name, cell: (c) => <strong>{c.name}</strong> },
          { key: "status", label: "Bidding", sort: (c) => c.status, cell: (c) => <span className={`pill ${c.status === "live" ? "ok" : ""}`}>{c.status === "live" ? "Open" : "Closed until legal review"}</span> },
          { key: "currency", label: "Currency", sort: (c) => c.currency, cell: (c) => c.currency },
          { key: "label", label: "Clients read", sort: (c) => c.apr_label, cell: (c) => c.apr_label },
          { key: "method", label: "Worked out as", sort: (c) => c.apr_method, cell: (c) => METHOD[c.apr_method] },
        ]}
        expand={(c, close) => { const w = waiting(c); return <div className="stack">
          <p>{c.apr_note || "No explanation is shown to clients."} <span className="muted">{EXAMPLE[c.apr_method]}.</span></p>
          {w ? <WaitingNote id={w.id} /> : <CountryForm c={c} onCancel={close} onDone={() => { close(); void reload(); }} />}
        </div>; }} />}
      {tab === "holidays" && <PublicHolidays view={view} reload={reload} />}
      {tab === "history" && <History id="countries-history" items={view.requests.filter((r) => r.status !== "pending").map((r) => ({
        id: r.id, title: r.op === "holidays.set" ? `Public holidays, ${nameOf(r.target_label.slice(0, 2))}${r.target_label.slice(2)}` : nameOf(r.target_label), outcome: r.status, by: r.checker_email, asked: r.maker_email, when: r.decided_at, reason: r.reason, note: r.decision_note, body: <ChangeTable r={r} decided /> }))} />}
    </Page>
  );
}

function CountryForm({ c, onCancel, onDone }: { c: Country; onCancel: () => void; onDone: () => void }) {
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
