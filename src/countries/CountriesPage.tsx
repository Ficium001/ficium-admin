/**
 * Countries: every country, and the rules offers follow there (api/_lib/market-fields.ts). A change is four-eyes and
 * applies to offers made or improved after it; existing offers keep theirs. Opening a country is a change like the
 * others, and asks who reviewed its rules. Public holidays have a tab of their own (PublicHolidays.tsx).
 */
import { useState } from "react";
import { MARKET_FIELDS, MARKET_KEYS, marketProblem, type MarketKey, type MarketRules, type MarketValue } from "../../api/_lib/market-fields";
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
        filters={[{ key: "status", label: "Bidding", options: [{ value: "live", label: "Open" }, { value: "draft", label: "Closed" }], test: (c, v) => c.status === v }]}
        columns={[
          { key: "name", label: "Country", sort: (c) => c.name, cell: (c) => <strong>{c.name}</strong> },
          { key: "status", label: "Bidding", sort: (c) => c.status, cell: (c) => <span className={`pill ${c.status === "live" ? "ok" : ""}`}>{c.status === "live" ? "Open" : "Closed"}</span> },
          { key: "currency", label: "Currency", sort: (c) => c.currency, cell: (c) => c.currency },
          { key: "banks", label: "Banks", num: true, sort: (c) => Number(c.banks ?? 0), cell: (c) => String(c.banks ?? "—") },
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

/** Every rule of a country, in the order somebody sets it up. */
export function CountryForm({ c, onCancel, onDone }: { c: Country; onCancel: () => void; onDone: () => void }) {
  // A rule the bank API does not send yet can't be changed here.
  const keys = MARKET_KEYS.filter((k) => c[k] !== undefined);
  const [draft, setDraft] = useState<Partial<MarketRules>>(() => Object.fromEntries(keys.map((k) => [k, c[k]!])));
  const [reviewer, setReviewer] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const clean = (v: MarketValue | undefined) => (typeof v === "string" ? v.trim() : v);
  const changed = keys.filter((k) => clean(draft[k]) !== c[k]);
  const wrong = changed.map((k) => marketProblem(k, clean(draft[k]))).find(Boolean)
    ?? (Number(draft.default_validity_days ?? 0) > Number(draft.max_validity_days ?? Infinity) ? "An offer's usual validity cannot be longer than the longest one." : null);
  const opens = draft.status === "live" && c.status !== "live";
  const ok = changed.length > 0 && !wrong && reason.trim().length >= 10 && (!opens || reviewer.trim().length >= 3);
  const set = (k: MarketKey, v: MarketValue) => setDraft((d) => ({ ...d, [k]: v }));
  const method = draft.apr_method as Country["apr_method"];
  return (
    <form className="confirm" onSubmit={async (e) => {
      e.preventDefault(); if (!ok) return; setBusy(true); setErr("");
      try {
        await ask({ op: "market.set", country: c.country, ...Object.fromEntries(changed.map((k) => [k, clean(draft[k])])),
          ...(opens && { reviewed_by: reviewer.trim() }), reason: reason.trim() });
        onDone();
      } catch (x) { setErr((x as Error).message); setBusy(false); }
    }}>
      {keys.map((k) => { const f = MARKET_FIELDS[k], id = `${k}-${c.country}`, v = draft[k]; return (
        <div className="fld" key={k}>
          {f.kind === "yes_no"
            ? <label className="check"><input type="checkbox" checked={v === true} onChange={(e) => set(k, e.target.checked)} /> {f.label}</label>
            : <><label htmlFor={id}>{f.label}{f.kind === "number" && ` (${f.unit})`}</label>
              {f.kind === "choice" ? <select id={id} value={String(v)} onChange={(e) => set(k, e.target.value)}>{Object.entries(f.options).map(([x, l]) => <option key={x} value={x}>{l}</option>)}</select>
                : f.kind === "number" ? <input id={id} type="number" min={f.min} max={f.max} value={Number.isNaN(v) ? "" : Number(v)} onChange={(e) => set(k, e.target.valueAsNumber)} />
                : <input id={id} type="text" maxLength={f.max} value={String(v)} onChange={(e) => set(k, e.target.value)} />}</>}
          {"hint" in f && <span className="hint">{f.hint}</span>}
        </div>); })}
      <p className="hint">{EXAMPLE[method]}.</p>
      {opens && <><p className="consequence" role="note">Banks in {c.name} can make offers as soon as a second admin approves.</p>
        <label htmlFor={`by-${c.country}`}>Who reviewed these rules?</label>
        <input type="text" id={`by-${c.country}`} maxLength={120} placeholder="Name and role" value={reviewer} onChange={(e) => setReviewer(e.target.value)} /></>}
      {method !== c.apr_method && Number(c.live_offers) > 0 && (
        <p className="hint">{String(c.live_offers)} live offer{Number(c.live_offers) === 1 ? " keeps its" : "s keep their"} current figure, so clients may compare offers worked out in two ways until those end.</p>
      )}
      <label htmlFor={`reason-${c.country}`}>Why?</label>
      <textarea id={`reason-${c.country}`} rows={2} maxLength={500} placeholder="Legal advice, regulation or date" value={reason} onChange={(e) => setReason(e.target.value)} />
      {(wrong ?? err) && <p className="err" role="alert">{wrong ?? err}</p>}
      <div className="actions">
        <button type="button" className="ghost" disabled={busy} onClick={onCancel}>Cancel</button>
        <button type="submit" className="primary" disabled={!ok || busy}>{busy ? "Sending…" : "Send for approval"}</button>
      </div>
    </form>
  );
}
