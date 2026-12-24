/**
 * API traffic (both sites; on the portal's site also by bank, BankCalls.tsx): every call that comes in to the product and every call that goes out,
 * grouped by channel, with how each is doing over the last 24 hours and a way to stop one.
 *
 * Pausing is immediate (stopping traffic is the safe direction). Resuming is four-eyes: one admin
 * asks, a different admin approves. The admin channel itself can never be paused. The admin database
 * enforces all of that; this page only shows what the product is actually doing, and says plainly
 * when it has not heard about a change yet.
 */
import { useState } from "react";
import { MIN_REASON } from "../../api/_lib/checks";
import { when as fmt } from "../shared/Decide";
import History from "../shared/History";
import { useLoad } from "../shared/useLoad";
import List, { optionsFrom } from "../ui/List";
import Page, { Facts, Pending, WaitingNote, useTab } from "../ui/Page";
import { load, pause, askResume, type Channel, type Loaded, type View } from "./api";
import BankCalls from "./BankCalls";
import { failures, failRate, health, millis, num, percent } from "./health";

export default function ApiTrafficPage() {
  // The banks do not wait for the channels.
  return useTab("traffic") === "banks" ? <Page id="traffic" tab="banks"><BankCalls /></Page> : <Channels />;
}

function Channels() {
  const { data: state, setData, error, reload } = useLoad(load);
  if (!state) return <Pending id="traffic" error={error} retry={reload} />;
  // A change answers with the fresh channels and requests; the live numbers are kept from the last full load.
  const apply = (next: View) => setData({
    ...state, ...next,
    channels: next.channels.map((c) => { const old = state.channels.find((o) => o.key === c.key); return { ...c, stats: old?.stats ?? null, applied: old?.applied ?? null }; }),
  });
  return <TrafficView state={state} onRefresh={reload}
    onPause={async (c, reason) => { apply(await pause(c, reason)); void reload(); }}
    onAskResume={async (c, reason) => apply(await askResume(c, reason))} />;
}

/** The page for a loaded state. No data access of its own, so it can be rendered and checked directly. */
export function TrafficView({ state, onRefresh, onPause, onAskResume, tab: asked, initiallyOpen = null }: {
  state: Loaded; onRefresh: () => void; tab?: string; initiallyOpen?: string | null;
  onPause: (c: Channel, reason: string) => Promise<void>;
  onAskResume: (c: Channel, reason: string) => Promise<void>;
}) {
  const here = useTab("traffic");
  const tab = asked ?? here;
  const list = state.channels.filter((c) => c.direction === (tab === "out" ? "outbound" : "inbound"));
  const stats = list.flatMap((c) => (c.stats ? [c.stats] : []));
  const total = stats.reduce((n, s) => n + s.total, 0), failed = stats.reduce((n, s) => n + failures(s), 0);
  const paused = state.channels.filter((c) => c.state === "paused").length;
  const pending = (c: Channel) => state.requests.find((r) => r.channel_key === c.key && r.status === "pending");
  const name = (key: string) => state.channels.find((c) => c.key === key)?.label ?? key;
  return (
    <Page id="traffic" tab={tab} actions={<button type="button" className="ghost" onClick={onRefresh}>Refresh</button>}>
      {state.telemetry_error && <p className="status warn" role="status"><strong>Live numbers are missing.</strong> {state.telemetry_error}. Each channel’s state below is still correct.</p>}
      {paused > 0 && <p className="status danger" role="status"><strong>{paused} channel{paused === 1 ? "" : "s"} paused.</strong></p>}
      {tab === "history" ? <History id="traffic-history" empty="Nothing yet. Every pause and resume is kept in the audit log with who did it and why."
          items={state.requests.filter((r) => r.status !== "pending").map((r) => ({ id: r.id, title: `Resume ${name(r.channel_key)}`, outcome: r.status, by: r.checker, asked: r.maker, when: r.decided_at ?? r.created_at, reason: r.reason, note: r.decision_note }))} />
        : <>
          <dl className="stat-row" aria-label="Summary">
            <div><dt>Calls in 24 h</dt><dd><strong>{num(total)}</strong><span className="muted">{state.generated_at ? `as of ${fmt(state.generated_at)}` : "no live numbers"}</span></dd></div>
            <div className={total > 0 && failed / total >= 0.02 ? "bad" : ""}><dt>Failed</dt><dd><strong>{total === 0 ? "—" : percent(failed / total)}</strong><span className="muted">no answer or server error</span></dd></div>
          </dl>
          <List key={tab} id={`traffic-${tab}`} label={tab === "out" ? "Going out" : "Coming in"} items={list} rowKey={(c) => c.key} open={initiallyOpen} empty="No channels."
            search={(c) => [c.label, c.peer, c.description, c.stats?.last_error].join(" ")} searchHint="Search channels"
            filters={[{ key: "health", label: "Health", options: optionsFrom(list, (c) => health(c).text), test: (c, v) => health(c).text === v }]}
            tone={(c) => (health(c).pill === "danger" ? "danger" : undefined)}
            columns={[
              { key: "label", label: "Channel", sort: (c) => c.label, cell: (c) => <><strong>{c.label}</strong><span className="sub">{c.peer}</span></> },
              { key: "health", label: "Health", sort: (c) => health(c).text, cell: (c) => <span className="pills"><span className={`pill ${health(c).pill}`}>{health(c).text}</span>{pending(c) && <span className="pill warn">Resume waiting</span>}</span> },
              { key: "calls", label: "Calls", num: true, sort: (c) => c.stats?.total, cell: (c) => (c.stats ? num(c.stats.total) : "—") },
              { key: "failed", label: "Failed", num: true, sort: (c) => (c.stats ? failRate(c.stats) : null), cell: (c) => (c.stats ? `${num(failures(c.stats))} (${percent(failRate(c.stats))})` : "—") },
              { key: "slow", label: "Slowest 5%", num: true, sort: (c) => c.stats?.p95_ms, cell: (c) => millis(c.stats?.p95_ms ?? null) },
              { key: "day", label: "24 hours", cell: (c) => (c.stats && c.stats.total > 0 ? <Bars total={c.stats.hourly_total} errors={c.stats.hourly_errors} /> : "—") },
            ]}
            expand={(c, close) => <ChannelBody c={c} waitingId={pending(c)?.id} canControl={state.can_control} onPause={async (r) => { await onPause(c, r); close(); }} onAskResume={async (r) => { await onAskResume(c, r); close(); }} />} />
        </>}
    </Page>
  );
}

function Bars({ total, errors }: { total: number[]; errors: number[] }) {
  const max = Math.max(1, ...total);
  const sum = total.reduce((a, b) => a + b, 0);
  return (
    <svg className="spark" viewBox="0 0 96 28" role="img" aria-label={`Calls per hour for the last 24 hours, ${num(sum)} in total`}>
      {total.map((t, i) => {
        const h = t === 0 ? 1 : Math.max(2, (t / max) * 26), e = errors[i] ?? 0, eh = t === 0 ? 0 : Math.min(h, Math.max(e > 0 ? 2 : 0, (e / t) * h));
        return (
          <g key={i}>
            <rect x={i * 4} y={27 - h} width="3" height={h} className="bar" />
            {eh > 0 && <rect x={i * 4} y={27 - eh} width="3" height={eh} className="bar err" />}
          </g>
        );
      })}
    </svg>
  );
}

function ChannelBody({ c, waitingId, canControl, onPause, onAskResume }: {
  c: Channel; waitingId: string | undefined; canControl: boolean; onPause: (reason: string) => Promise<void>; onAskResume: (reason: string) => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const s = c.stats, on = c.state === "enabled";
  return (
    <div className="stack">
      <p>{c.description}</p>
      {!s ? <p className="muted">No numbers for this channel.</p> : s.total === 0 ? <p className="muted">No calls in the last 24 hours.</p>
        : <Facts rows={[["Refused (4xx)", num(s.client_errors)], ["Held by a pause", num(s.blocked)], ["Typical answer", millis(s.p50_ms)], ["Slowest 5%", millis(s.p95_ms)]]} />}
      {s?.last_error && <p className="err">Last failure{s.last_error_at ? ` (${fmt(s.last_error_at)})` : ""}: {s.last_error}</p>}
      {!on && <p className="consequence">Paused{c.updated_by ? ` by ${c.updated_by}` : ""} on {fmt(c.updated_at)}{c.state_reason ? `: “${c.state_reason}”` : ""}</p>}
      {!c.pausable ? <p className="hint">This channel cannot be paused. {c.lock_reason}</p>
        : waitingId ? <WaitingNote id={waitingId}>Resuming is waiting for a second admin. Traffic stays stopped until then.</WaitingNote>
        : !canControl ? <p className="hint">You can see this page but not change channels.</p>
        : !open ? <div className="actions left"><button type="button" className={`ghost${on ? " destructive-ghost" : ""}`} onClick={() => setOpen(true)}>{on ? "Pause…" : "Ask to resume…"}</button></div>
        : <Reason grave={on} id={c.key}
            consequence={on ? "Stops this channel now. A second admin must approve starting it again." : "A second admin must approve before traffic flows again."}
            label={on ? "Why are you pausing it?" : "Why is it safe to resume?"}
            placeholder={on ? "e.g. the provider key may be exposed; stop calls until it is rotated" : "e.g. key rotated and checked in the sandbox"}
            submit={on ? "Pause now" : "Ask for approval"} onCancel={() => setOpen(false)} onSave={on ? onPause : onAskResume} />}
    </div>
  );
}

function Reason({ id, grave, consequence, label, placeholder, submit, onCancel, onSave }: {
  id: string; grave: boolean; consequence: string; label: string; placeholder: string; submit: string;
  onCancel: () => void; onSave: (reason: string) => Promise<void>;
}) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const ok = reason.trim().length >= MIN_REASON;
  return (
    <form className={`confirm ${grave ? "grave" : ""}`}
      onSubmit={async (e) => { e.preventDefault(); if (!ok) return; setBusy(true); setErr("");
        try { await onSave(reason.trim()); } catch (x) { setErr((x as Error).message); setBusy(false); } }}>
      <p className="consequence">{consequence}</p>
      <label htmlFor={`why-${id}`}>{label}</label>
      <textarea id={`why-${id}`} rows={2} value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} placeholder={placeholder} />
      <p className="hint">{ok ? "This reason is saved in the audit log with your name." : `At least ${MIN_REASON} characters.`}</p>
      {err && <p className="err" role="alert">{err}</p>}
      <div className="actions">
        <button type="button" className="ghost" onClick={onCancel} disabled={busy}>Cancel</button>
        <button type="submit" className={grave ? "primary destructive" : "primary"} disabled={!ok || busy}>{busy ? "Saving…" : submit}</button>
      </div>
    </form>
  );
}
