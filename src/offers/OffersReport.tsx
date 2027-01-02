/**
 * Offers > Reporting: how often each offer is seen, opened, saved and shared, how its video does, and what came of it, up to a
 * finished deal. The borrower app counts; there are only totals here, and no client is named.
 */
import { useEffect, useState } from "react";
import type { Counts, Day, Use } from "../../api/offers";
import { csv, download } from "../shared/csv";
import { useLoad } from "../shared/useLoad";
import List from "../ui/List";
import { Fold } from "../ui/Page";
import { loadUse, type State } from "./api";
import { productOf } from "./describe";

const PERIODS = [[7, "7 days"], [30, "30 days"], [90, "90 days"], [365, "12 months"]] as const;
const LINES = [["viewed", "Views"], ["opened", "Opened"], ["saved", "Saved"], ["shared", "Shared"], ["asked", "Requests"]] as const;
const ZERO: Counts = { viewed: 0, people: 0, opened: 0, saved: 0, shared: 0, played: 0, finished: 0, asked: 0, answered: 0, accepted: 0, done: 0 };
const int = (n: number) => n.toLocaleString("en-GB");
const share = (part: number, whole: number) => (part > 0 && part / whole < 0.001 ? "under 0.1%" : whole > 0 ? `${((part / whole) * 100).toLocaleString("en-GB", { maximumFractionDigits: part / whole < 0.1 ? 1 : 0 })}%` : "—");
const of = (part: number, whole: number, what: string) => (whole > 0 ? `${share(part, whole)} of ${what}` : "");
const add = (rows: Counts[]) => rows.reduce((t, r) => Object.fromEntries(Object.keys(ZERO).map((k) => [k, t[k as keyof Counts] + r[k as keyof Counts]])) as Counts, ZERO);

export type Row = Counts & { id: string; title: string; product: string; category: string; format: string };

/** Every offer clients saw in the period. Those deleted since are one row, so the totals stay right. */
export function rowsOf(s: State, use: Use): Row[] {
  const gone = Object.entries(use.posts).filter(([id]) => !s.posts.some((p) => p.id === id)).map(([, u]) => u);
  const rows = s.posts.filter((p) => use.posts[p.id]).map((p): Row => {
    const d = p.shown ?? p;
    return { ...use.posts[p.id]!, id: p.id, title: d.title, product: productOf(s, d.product)?.label ?? d.product,
      category: s.categories.find((c) => c.code === d.category)?.label ?? d.category, format: d.video ? "Video" : d.more ? "Photos" : d.image ? "Picture" : "Text only" };
  });
  return gone.length ? [...rows, { ...add(gone), id: "gone", title: "Deleted offers", product: "", category: "Deleted", format: "Deleted" }] : rows;
}

export function reportCsv(rows: Row[], label: string): string {
  const head = ["Offer", "Product", "Category", "Format", "Views", "Phones reached", "Opened", "Saved", "Shared", "Video: 3 seconds", "Video: to the end", "Requests", "With a bank's offer", "Accepted", "Deals done"];
  return csv([[`Ficium offers, last ${label}`], [], head, ...[...rows, { ...add(rows), title: "Total", product: "", category: "", format: "" }].map((r) =>
    [r.title, r.product, r.category, r.format, r.viewed, r.people, r.opened, r.saved, r.shared, r.played, r.finished, r.asked, r.answered, r.accepted, r.done])]);
}

/** `post`: the page of one offer. */
export default function OffersReport({ state, post }: { state: State; post?: string }) {
  const [days, setDays] = useState(30);
  useEffect(() => { if (post) window.scrollTo(0, 0); }, [post]);   // opened from a row far down the list
  return <Period key={`${days} ${post}`} state={state} post={post} days={days} onDays={setDays} />;
}

function Period({ state, post, days, onDays }: { state: State; post?: string; days: number; onDays: (d: number) => void }) {
  const { data: use, error, reload } = useLoad(() => loadUse(days, post));
  return <ReportView state={state} one={!!post} use={use} days={days} onDays={onDays} error={error} retry={reload} />;
}

export function ReportView({ state, use, days, onDays, error, retry, one = false }: { state: State; one?: boolean; use: Use | null; days: number; onDays: (d: number) => void; error?: string; retry?: () => void }) {
  const label = PERIODS.find(([d]) => d === days)![1], rows = use ? rowsOf(state, use) : [], all = add(rows);
  return (
    <div className="stack">
      <div className="report-top">
        <div className="segmented" role="group" aria-label="Period">
          {PERIODS.map(([d, words]) => <button key={d} type="button" className="ghost" aria-pressed={d === days} onClick={() => onDays(d)}>{words}</button>)}
        </div>
        {!one && rows.length > 0 && <button type="button" className="ghost" onClick={() => download(`ficium-offers-${days}-days.csv`, reportCsv(rows, label))}>Download CSV</button>}
      </div>
      {error ? <div className="status danger" role="alert"><p><strong>The counts can't be shown right now.</strong> {error}</p><div className="actions left"><button type="button" className="ghost" onClick={retry}>Try again</button></div></div>
        : !use ? <div className="skeleton" role="status"><span className="sr-only">Loading…</span><i /><i /><i /></div>
        : rows.length === 0 ? <p className="empty-box">No client has seen {one ? "this offer" : "an offer"} in the last {label}.</p> : <>
          <dl className="stat-row narrow">
            <Figure term="Views" value={int(all.viewed)} sub={`on ${int(all.people)} new ${all.people === 1 ? "phone or browser" : "phones and browsers"}`} />
            <Figure term="Opened" value={int(all.opened)} sub={of(all.opened, all.viewed, "views")} />
            <Figure term="Saved" value={int(all.saved)} sub="and still saved" />
            <Figure term="Shared" value={int(all.shared)} sub={of(all.shared, all.viewed, "views")} />
            <Figure term="Requests" value={int(all.asked)} sub={of(all.asked, all.opened, "opened")} />
            <Figure term="Deals done" value={int(all.done)} sub={of(all.done, all.asked, "requests")} />
          </dl>
          {rows.some((r) => r.format === "Video") && <p>Video: {int(all.played)} watched three seconds, {int(all.finished)} to the end.</p>}
          <Daily days={use.days} />
          <Fold title={`From view to deal, last ${label}`}>
            <ol className="funnel" aria-label="From view to deal">
              {([["Viewed", all.viewed, 0], ["Opened", all.opened, all.viewed], ["Request posted", all.asked, all.opened], ["Got a bank's offer", all.answered, all.asked], ["Accepted by the client", all.accepted, all.answered], ["Deal done", all.done, all.accepted]] as const)
                .map(([step, n, before], i) => <li key={step}>
                  <span className="funnel-label">{step}</span>
                  <span className="funnel-bar" aria-hidden="true"><span style={{ width: `${all.viewed ? Math.min(100, Math.max(n > 0 ? 1 : 0, (n / all.viewed) * 100)) : 0}%` }} /></span>
                  <span className="funnel-n">{int(n)}</span><span className="muted funnel-note">{i > 0 && before > 0 && `${share(n, before)} of the step before`}</span></li>)}
            </ol>
          </Fold>
          {!one && <>
          <h2>Each offer</h2>
          <List id="offers-report" label="Each offer" items={rows} rowKey={(r) => r.id} empty="None." initialSort={{ key: "viewed", dir: "desc" }} search={(r) => `${r.title} ${r.product}`} searchHint="Search offers"
            filters={[pick("category", "Category", rows, (r) => r.category), pick("format", "Format", rows, (r) => r.format)]}
            columns={[
              { key: "title", label: "Offer", sort: (r) => r.title, cell: (r) => <><strong>{r.title}</strong><span className="sub">{[r.product, r.format].filter(Boolean).join(" · ")}</span></> },
              num("viewed", "Views"), num("opened", "Opened"),
              { key: "rate", label: "Open rate", num: true, sort: (r) => (r.viewed ? r.opened / r.viewed : 0), cell: (r) => share(r.opened, r.viewed) },
              num("saved", "Saved"), num("shared", "Shared"),
              { key: "played", label: "Video played", num: true, sort: (r) => r.played, cell: (r) => (r.format === "Video" ? int(r.played) : "—") },
              num("asked", "Requests"), num("done", "Deals done"),
            ]}
            href={(r) => (r.id === "gone" ? "#offers/report" : `#offers/report/${r.id}`)} />
          <Groups title="By category" rows={rows} by={(r) => r.category} />
          <Groups title="By format" rows={rows} by={(r) => r.format} />
          </>}
        </>}
      <p className="hint">A view is half of the offer on the screen for a second, counted once in 30 minutes. A video is played after three seconds. A request counts in the period it was posted, with whatever came of it since. Days are in UTC.</p>
    </div>
  );
}

type Key = keyof Counts;
const num = (key: Key, label: string) => ({ key, label, num: true, sort: (r: Row) => r[key], cell: (r: Row) => int(r[key]) });
const pick = (key: string, label: string, rows: Row[], of: (r: Row) => string) => ({ key, label, options: [...new Set(rows.map(of))].sort().map((v) => ({ value: v, label: v })), test: (r: Row, v: string) => of(r) === v });

function Figure({ term, value, sub }: { term: string; value: string; sub: string }) {
  return <div><dt>{term}</dt><dd><strong>{value}</strong><span className="muted">{sub}</span></dd></div>;
}

function Groups({ title, rows, by }: { title: string; rows: Row[]; by: (r: Row) => string }) {
  const groups = [...new Set(rows.map(by))].map((name) => ({ name, n: rows.filter((r) => by(r) === name).length, ...add(rows.filter((r) => by(r) === name)) })).sort((a, b) => b.viewed - a.viewed);
  return (
    <Fold title={title}>
      <div className="wide"><table className="table">
        <caption className="sr-only">{title}</caption>
        <thead><tr><th scope="col">{title.slice(3).replace(/^./, (c) => c.toUpperCase())}</th>{["Offers", "Views", "Open rate", "Saved", "Shared", "Requests"].map((h) => <th key={h} scope="col" className="num">{h}</th>)}</tr></thead>
        <tbody>{groups.map((g) => <tr key={g.name}><th scope="row">{g.name}</th>{[g.name === "Deleted" ? "—" : g.n, int(g.viewed), share(g.opened, g.viewed), int(g.saved), int(g.shared), int(g.asked)].map((v, i) => <td key={i} className="num">{v}</td>)}</tr>)}</tbody>
      </table></div>
    </Fold>
  );
}

/** One line at a time. Longer periods are drawn by week, so each bar can still be read. */
function Daily({ days }: { days: Day[] }) {
  const [what, setWhat] = useState<(typeof LINES)[number][0]>("viewed");
  const step = days.length > 31 ? 7 : 1, bars: { day: string; n: number }[] = [];
  for (let end = days.length; end > 0; end -= step) { const part = days.slice(Math.max(0, end - step), end); bars.unshift({ day: part[0]!.day, n: part.reduce((t, d) => t + d[what], 0) }); }
  const max = Math.max(1, ...bars.map((b) => b.n)), words = LINES.find(([k]) => k === what)![1];
  const date = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
  const say = (b: { day: string; n: number }) => `${step === 7 ? "Week from " : ""}${date(b.day)}: ${int(b.n)}`;
  if (bars.length === 0) return null;
  return (
    <Fold title={step === 7 ? "Each week" : "Each day"}>
      <div className="segmented" role="group" aria-label="What to show">
        {LINES.map(([k, l]) => <button key={k} type="button" className="ghost" aria-pressed={k === what} onClick={() => setWhat(k)}>{l}</button>)}
      </div>
      <div className="weekly" role="list" aria-label={words}>
        {bars.map((b) => <div key={b.day} className="weekly-col" role="listitem" title={say(b)} aria-label={say(b)}><span className="weekly-bar" style={{ height: `${(b.n / max) * 100}%` }} /></div>)}
      </div>
      <div className="weekly-axis" aria-hidden="true"><span>{date(bars[0]!.day)}</span><span>most: {int(max)}</span><span>{date(days.at(-1)!.day)}</span></div>
    </Fold>
  );
}
