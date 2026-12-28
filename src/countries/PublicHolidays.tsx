/**
 * Public holidays per country and year. They are loaded online every day and reach the banks by themselves. Once a list
 * is checked here (two admins), the online source no longer changes it: a difference is only shown, to accept or not.
 */
import { useState } from "react";
import { ask, type loadCountries, type Holidays } from "../institutions/api";
import List from "../ui/List";
import { WaitingNote } from "../ui/Page";

type View = Awaited<ReturnType<typeof loadCountries>>;
type Row = Pick<Holidays, "id" | "country" | "name" | "year"> & { list: Holidays | null };
type Days = Record<string, string>;

const dayWords = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "long", timeZone: "UTC" });
/** Dates one list has and the other doesn't. */
const onlyIn = (a: Days, b: Days) => Object.keys(a).filter((d) => !(d in b)).sort();

/** The online dates, with the names we already use. */
export const takeOnline = (online: Days, ours: Days): Days => Object.fromEntries(Object.keys(online).map((d) => [d, ours[d] ?? online[d]!]));
type Line = { day: string; name: string };
/** What stops these lines from being sent. "": nothing said yet, a line is still empty. */
export function problemWith(lines: Line[], year: number): string | null {
  if (lines.some((x) => !x.day || !x.name.trim())) return "";
  if (new Set(lines.map((x) => x.day)).size < lines.length) return "Two holidays have the same date. Put both names on one line.";
  const outside = lines.find((x) => !x.day.startsWith(`${year}-`));
  if (outside) return `${outside.name} is not in ${year}.`;
  return lines.length < 3 ? "A year has at least 3 public holidays." : null;
}

/** Every list there is, and this year and next for the open countries that have none. */
export function holidayRows(view: Pick<View, "countries" | "holidays">, thisYear = new Date().getFullYear()): Row[] {
  const have = (view.holidays ?? []).map((h) => ({ id: h.id, country: h.country, name: h.name, year: Number(h.year), list: h }));
  const missing = view.countries.filter((c) => c.status === "live").flatMap((c) => [thisYear, thisYear + 1].map((year) => ({ id: `${c.country}:${year}`, country: c.country, name: c.name, year, list: null })));
  return [...have, ...missing.filter((m) => !have.some((h) => h.id === m.id))].sort((a, b) => a.name.localeCompare(b.name) || a.year - b.year);
}

export function PublicHolidays({ view, reload }: { view: View; reload: () => unknown }) {
  if (!view.holidays) return <p className="muted">The bank API doesn&apos;t have public holidays yet. They show here after its next release.</p>;
  const status = (r: Row) => (!r.list ? ["", "No list yet"] : r.list.online ? ["warn", "Online differs"] : r.list.checked ? ["ok", "Checked"] : ["", "Online, not checked"]) as [string, string];
  return (
    <List id="holidays" label="Public holidays" items={holidayRows(view)} rowKey={(r) => r.id} empty="No open country." search={(r) => `${r.name} ${r.year}`} searchHint="Search by country or year"
      columns={[
        { key: "name", label: "Country", sort: (r) => r.name, cell: (r) => <strong>{r.name}</strong> },
        { key: "year", label: "Year", sort: (r) => r.year, cell: (r) => r.year },
        { key: "days", label: "Holidays", sort: (r) => Object.keys(r.list?.days ?? {}).length, cell: (r) => (r.list ? Object.keys(r.list.days).length : "—") },
        { key: "status", label: "Status", sort: (r) => status(r)[1], cell: (r) => <span className={`pill ${status(r)[0]}`}>{status(r)[1]}</span> },
        { key: "banks", label: "Banks using it", sort: (r) => Number(r.list?.banks ?? 0), cell: (r) => (r.list ? String(r.list.banks) : "—") },
      ]}
      expand={(r, close) => {
        const waiting = view.requests.find((x) => x.status === "pending" && x.target_key === `holidays:${r.id}`);
        return waiting ? <WaitingNote id={waiting.id} /> : <HolidayForm r={r} onCancel={close} onDone={() => { close(); void reload(); }} />;
      }} />
  );
}

let next = 1;
const rowsOf = (d: Days) => Object.entries(d).sort(([a], [b]) => a.localeCompare(b)).map(([day, name]) => ({ id: next++, day, name }));

export function HolidayForm({ r, onCancel, onDone }: { r: Row; onCancel: () => void; onDone: () => void }) {
  const was = r.list?.days ?? {}, online = r.list?.online ?? null;
  const [rows, setRows] = useState(() => rowsOf(was));
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const set = (id: number, p: { day?: string; name?: string }) => setRows(rows.map((x) => (x.id === id ? { ...x, ...p } : x)));
  const days: Days = Object.fromEntries(rows.map((x) => [x.day, x.name.trim()]));
  const problem = problemWith(rows, r.year);
  const changed = JSON.stringify(Object.entries(days).sort()) !== JSON.stringify(Object.entries(was).sort());
  const ok = problem === null && (changed || !r.list?.checked) && reason.trim().length >= 10;
  return (
    <form className="confirm" onSubmit={async (e) => {
      e.preventDefault(); if (!ok) return; setBusy(true); setErr("");
      try { await ask({ op: "holidays.set", country: r.country, year: r.year, days, reason: reason.trim() }); onDone(); }
      catch (x) { setErr((x as Error).message); setBusy(false); }
    }}>
      <p className="hint">{!r.list ? "Nothing was found online yet. Add the holidays from the official notice."
        : r.list.checked ? `Source: ${r.list.source}. The online source doesn't change a checked list.`
        : "Loaded online and already used by the banks. Check it against the official notice, correct it if needed, then send it."}</p>
      {online && (
        <div className="consequence" role="note">
          <p>The online source is different.{onlyIn(online, was).length > 0 && ` Only online: ${onlyIn(online, was).map((d) => `${online[d]}, ${dayWords(d)}`).join("; ")}.`}{onlyIn(was, online).length > 0 && ` Only here: ${onlyIn(was, online).map((d) => `${was[d]}, ${dayWords(d)}`).join("; ")}.`}</p>
          <button type="button" className="ghost" onClick={() => setRows(rowsOf(takeOnline(online, was)))}>Use the online dates</button>
        </div>
      )}
      <fieldset className="holidays">
        <legend>Public holidays in {r.name}, {r.year}</legend>
        {rows.map((x) => (
          <div key={x.id} className="holiday">
            <input type="date" aria-label={`Date of ${x.name || "the holiday"}`} min={`${r.year}-01-01`} max={`${r.year}-12-31`} value={x.day} onChange={(e) => set(x.id, { day: e.target.value })} />
            <input type="text" aria-label={`Name, ${x.day || "new"}`} maxLength={100} value={x.name} onChange={(e) => set(x.id, { name: e.target.value })} />
            <button type="button" className="ghost" aria-label={`Remove ${x.name || "this line"}`} onClick={() => setRows(rows.filter((y) => y.id !== x.id))}>Remove</button>
          </div>
        ))}
        <button type="button" className="ghost" onClick={() => setRows([...rows, { id: next++, day: "", name: "" }])}>Add a holiday</button>
      </fieldset>
      <label htmlFor={`why-${r.id}`}>Why?</label>
      <textarea id={`why-${r.id}`} rows={2} maxLength={500} placeholder="Official notice and its date" value={reason} onChange={(e) => setReason(e.target.value)} />
      <p className="hint">When approved, every bank in {r.name} that is closed on public holidays gets this list, and the deadlines of its deals move.</p>
      {(problem || err) && <p className="err" role="alert">{problem || err}</p>}
      <div className="actions">
        <button type="button" className="ghost" disabled={busy} onClick={onCancel}>Cancel</button>
        <button type="submit" className="primary" disabled={!ok || busy}>{busy ? "Sending…" : r.list && !changed && !r.list.checked ? "Confirm this list" : "Send for approval"}</button>
      </div>
    </form>
  );
}
