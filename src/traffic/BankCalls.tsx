/**
 * API traffic, by bank (portal site): is each bank's own integration working, and the one call a
 * bank asks about. A bank quotes the request id from its error; here it finds the call, why it was
 * refused and what the bank should do. The bank's administrators see the same in their portal.
 */
import { useState } from "react";
import type { BankCall, BankTraffic, CallPage } from "../../api/_lib/api-traffic";
import { when } from "../shared/Decide";
import { useLoad } from "../shared/useLoad";
import List from "../ui/List";
import { Facts } from "../ui/Page";
import { loadBanks, loadCalls } from "./api";
import { millis, num, percent } from "./health";

/** One word for how a bank's integration is doing. */
export function bankHealth(b: BankTraffic): { text: string; pill: "" | "ok" | "warn" | "danger" } {
  if (b.failing_since) return { text: "Calls failing", pill: "danger" };
  if (b.not_answering > 0) return { text: "Webhook not answering", pill: "warn" };
  if (b.not_delivered > 0) return { text: "Events not delivered", pill: "warn" };
  return b.calls > 0 ? { text: "Working", pill: "ok" } : { text: "No calls", pill: "" };
}

export default function BankCalls() {
  const { data: banks, error, reload } = useLoad(loadBanks);
  return (
    <>
      <FindCall />
      {error ? <div className="status danger" role="alert"><p>{error}</p><div className="actions left"><button type="button" className="ghost" onClick={reload}>Try again</button></div></div>
        : !banks ? <p className="muted" role="status">Loading…</p> : <Banks banks={banks} />}
    </>
  );
}

function FindCall() {
  const [q, setQ] = useState("");
  const [found, setFound] = useState<BankCall[] | null>(null);
  const [error, setError] = useState("");
  const find = async () => {
    setError(""); setFound(null);
    try { setFound((await loadCalls({ q: q.trim() })).calls); } catch (x) { setError((x as Error).message); }
  };
  return (
    <section aria-label="Find a call">
      <form className="list-tools" onSubmit={(e) => { e.preventDefault(); if (q.trim()) void find(); }}>
        <div className="list-search" style={{ maxWidth: 460, flexBasis: 320 }}>
          <label htmlFor="find-call" className="sr-only">Find a call</label>
          <input id="find-call" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a call: request id, or a deal or bid id" maxLength={300} autoComplete="off" style={{ paddingLeft: 12 }} />
        </div>
        <button type="submit" className="primary" disabled={!q.trim()}>Find</button>
      </form>
      {error && <p className="err" role="alert">{error}</p>}
      {found && <><Calls calls={found} empty="No bank made a call with this id in the last 90 days." /><h2>Banks</h2></>}
    </section>
  );
}

export function Banks({ banks, open = null }: { banks: BankTraffic[]; open?: string | null }) {
  return (
    <List id="traffic-banks" label="Banks" items={banks} rowKey={(b) => b.institution_id} open={open} empty="No bank has an API key or a webhook yet." search={(b) => b.name} searchHint="Search banks"
      tone={(b) => (bankHealth(b).pill === "danger" ? "danger" : undefined)}
      columns={[
        { key: "name", label: "Bank", sort: (b) => b.name, cell: (b) => <><strong>{b.name}</strong><span className="sub">{b.last_used_at ? `Last call ${when(b.last_used_at)}` : "Never called"}</span></> },
        { key: "health", label: "Health", sort: (b) => bankHealth(b).text, cell: (b) => <span className={`pill ${bankHealth(b).pill}`}>{bankHealth(b).text}</span> },
        { key: "calls", label: "Calls in 24 h", num: true, sort: (b) => b.calls, cell: (b) => num(b.calls) },
        { key: "failed", label: "Failed", num: true, sort: (b) => (b.calls ? b.failed / b.calls : null), cell: (b) => (b.calls ? `${num(b.failed)} (${percent(b.failed / b.calls)})` : "—") },
        { key: "keys", label: "Keys", num: true, sort: (b) => b.keys, cell: (b) => num(b.keys) },
        { key: "hooks", label: "Webhooks", num: true, sort: (b) => b.endpoints, cell: (b) => num(b.endpoints) },
      ]}
      expand={(b) => <OneBank bank={b} />} />
  );
}

function OneBank({ bank: b }: { bank: BankTraffic }) {
  const [failed, setFailed] = useState(true);
  const [page, setPage] = useState<CallPage | null>(null);
  const [error, setError] = useState("");
  const load = async (only: boolean, next?: CallPage["next"]) => {
    setError("");
    try {
      const got = await loadCalls({ institution_id: b.institution_id, failed: only }, next);
      setFailed(only); setPage(next && page ? { calls: [...page.calls, ...got.calls], next: got.next } : got);
    } catch (x) { setError((x as Error).message); }
  };
  return (
    <div className="stack">
      <Facts rows={[
        ["Calls failing since", b.failing_since && when(b.failing_since)], ["Webhooks not answering", b.not_answering || null],
        ["Events not delivered in 7 days", b.not_delivered || null]]} />
      {error && <p className="err" role="alert">{error}</p>}
      {!page ? <div className="actions left"><button type="button" className="ghost" onClick={() => void load(true)}>Show failed calls</button><button type="button" className="ghost" onClick={() => void load(false)}>Show all calls</button></div>
        : <>
          <Calls calls={page.calls} empty={failed ? "None failed in the last 90 days." : "No calls in the last 90 days."} />
          <div className="actions left">
            {page.next && <button type="button" className="ghost" onClick={() => void load(failed, page.next)}>Older calls</button>}
            <button type="button" className="link" onClick={() => void load(!failed)}>{failed ? "Show all calls" : "Show only failed ones"}</button>
          </div></>}
    </div>
  );
}

/** What was called, why it was refused and what the bank should do. */
export function Calls({ calls, empty }: { calls: BankCall[]; empty: string }) {
  if (calls.length === 0) return <p className="empty-box">{empty}</p>;
  return (
    <ul className="stack" style={{ listStyle: "none", padding: 0 }}>
      {calls.map((c) => (
        <li key={c.id} className="stack" style={{ borderTop: "1px solid var(--line)", paddingTop: 16 }}>
          <p><strong>{c.title}</strong> <span className={`pill ${c.error ? "danger" : "ok"}`}>{c.status}{c.error ? ` ${c.error}` : ""}</span><span className="sub">{c.bank}, {when(c.at)}</span></p>
          <Facts rows={[
            ["Why", c.error && [c.means, c.message].filter(Boolean).join(" ")], ["What the bank does", c.fix?.replaceAll("`", "")],
            ["Address", `${c.method} ${c.path}`], ["Key", `${c.key_label} (${c.key_prefix}…)`], ["From", c.client_ip], ["Took", millis(c.duration_ms)], ["Request id", c.request_id]]} />
        </li>
      ))}
    </ul>
  );
}
