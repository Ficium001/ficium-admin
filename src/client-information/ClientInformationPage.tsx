import { useEffect, useState } from "react";
import { MIN_REASON } from "../../api/_lib/checks";
import { load, loosens, save, CLIENT_INFORMATION, type Setting, type State } from "../settings/api";
import { fmt, show, STAGE_LABEL, Waiting } from "../settings/Waiting";

const STAGES = ["accepted", "bid", "posted"] as const;
const WHAT: Record<(typeof STAGES)[number], string> = {
  accepted: "Only the bank whose offer the client accepts.",
  bid: "A bank that bids with its name, and only if the client chooses to share early.",
  posted: "Every bank. The client must agree before posting.",
};
const ORDER = ["full_name", "phone", "email", "address", "date_of_birth", "document_number"];
const rank = (s: Setting) => ORDER.indexOf(s.key.split(".")[1] ?? "");
const words = (l: string[]) => (l.length < 2 ? l[0] ?? "" : `${l.slice(0, -1).join(", ")} and ${l.at(-1)}`);
const low = (s: Setting) => (s.label === "ID number" ? s.label : s.label.toLowerCase());

/** What banks see at each moment, in one glance. */
export function Summary({ items }: { items: Setting[] }) {
  const upTo = (n: number) => items.filter((s) => STAGES.indexOf(s.value as (typeof STAGES)[number]) >= n).map(low);
  const posted = upTo(2), bid = upTo(1);
  return (
    <ul>
      <li><strong>When a request is posted:</strong> {posted.length ? `every bank sees the client's ${words(posted)}.` : "the client is anonymous."}</li>
      <li><strong>Once a bank has bid with its name:</strong> {bid.length > posted.length ? `that bank can also get the ${words(bid.filter((x) => !posted.includes(x)))}, if the client chose to share early.` : "nothing more."}</li>
      <li><strong>After the client accepts:</strong> the chosen bank gets everything.</li>
    </ul>
  );
}

/**
 * Client information: per item, when banks see it. Setting it later (safer) applies at once;
 * earlier needs a second admin. Same rules, history and approvals as App settings.
 */
export default function ClientInformationPage() {
  const [state, setState] = useState<State | null>(null);
  const [error, setError] = useState("");
  useEffect(() => { load().then(setState).catch((e) => setError(e.message)); }, []);
  if (error && !state) return <main className="shell"><p className="fatal" role="alert">{error}</p></main>;
  if (!state) return <main className="shell"><p className="muted">Loading client information…</p></main>;
  return <ClientInformation state={state} onState={setState} />;
}

export function ClientInformation({ state, onState }: { state: State; onState: (s: State) => void }) {
  const [editing, setEditing] = useState<{ key: string; to: string } | null>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const items = state.settings.filter((s) => s.group === CLIENT_INFORMATION).sort((a, b) => rank(a) - rank(b));
  const waiting = (key: string) => state.requests.find((r) => r.key === key && r.status === "pending");
  const history = state.history.filter((h) => items.some((s) => s.key === h.key));
  const apply = async (s: Setting, to: string) => {
    setBusy(true); setError("");
    try { onState(await save(s, to, reason.trim())); setEditing(null); setReason(""); }
    catch (e) { setError(e instanceof Error ? e.message : "Could not save"); }
    finally { setBusy(false); }
  };

  return (
    <main className="shell">
      <header className="page-head">
        <h1>Client information</h1>
        <p className="muted">Choose when banks see each item about a client. Showing something later applies at once; showing it
          earlier needs a second admin. New requests follow a change within about ten minutes. Requests already posted keep what the client agreed to.</p>
      </header>

      <section style={{ marginTop: 24 }}><h2>What banks see now</h2><Summary items={items} /></section>

      <section style={{ marginTop: 24 }}>
        <h2>Items</h2>
        <ul className="board">
          {items.map((s) => {
            const req = waiting(s.key);
            const to = editing?.key === s.key ? editing.to : null;
            const asks = to !== null && loosens(s, to);
            return (
              <li key={s.key} className="breaker on">
                <fieldset disabled={!state.can.change || !!req || busy} style={{ border: 0, padding: 0, margin: 0 }}>
                  <legend style={{ float: "left", width: "100%", padding: "0 0 6px" }}><strong>{s.label}</strong></legend>
                  {STAGES.map((stage) => (
                    <label key={stage} style={{ display: "flex", gap: 8, alignItems: "baseline", padding: "4px 0", clear: "both" }}>
                      <input type="radio" name={s.key} value={stage} checked={(to ?? s.value) === stage}
                        onChange={() => { setError(""); setReason(""); setEditing(stage === s.value ? null : { key: s.key, to: stage }); }} />
                      <span>{STAGE_LABEL[stage]}<br /><span className="muted">{WHAT[stage]}</span></span>
                    </label>
                  ))}
                </fieldset>
                {to !== null && !req && (
                  <div className="confirm">
                    <p className="consequence">{asks
                      ? `Banks would see the client's ${low(s)} earlier, so a second admin must approve it before it applies.`
                      : `Banks will see the client's ${low(s)} later. This applies at once, and stops it being sent for requests already posted if it hasn't left yet.`}</p>
                    {to === "posted" && s.key.endsWith("document_number") &&
                      <p className="consequence">An ID number shown to every bank, including those that never bid, is hard to justify under the Data Protection Act. Take advice first.</p>}
                    <label>Reason<textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} /></label>
                    {error && <p className="fatal" role="alert">{error}</p>}
                    <div className="actions">
                      <button onClick={() => setEditing(null)} disabled={busy}>Cancel</button>
                      <button className="primary" disabled={busy || reason.trim().length < MIN_REASON} onClick={() => apply(s, to)}>
                        {busy ? "Saving…" : asks ? "Ask for approval" : "Save"}</button>
                    </div>
                  </div>
                )}
                {req && <Waiting setting={s} req={req} canApprove={state.can.approve} onDone={onState} />}
              </li>
            );
          })}
        </ul>
      </section>

      <section className="history">
        <h2>Change history</h2>
        {history.length === 0 ? <p className="muted">No changes yet.</p> : (
          <ul>{history.map((h) => {
            const s = items.find((x) => x.key === h.key)!;
            return (
              <li key={h.id}>
                <p><strong>{s.label}</strong>: {show(s, h.old_value)} → {show(s, h.new_value)} by {h.actor}
                  {h.requested_by && <> (asked by {h.requested_by})</>}, {fmt(h.changed_at)}</p>
                {h.reason && <p className="muted">{h.reason}</p>}
              </li>
            );
          })}</ul>
        )}
      </section>
    </main>
  );
}
