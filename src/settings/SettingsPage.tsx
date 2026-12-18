import { useEffect, useState } from "react";
import { MIN_REASON } from "../../api/_lib/checks";
import { load, save, decide, loosens, type State, type Setting, type Value, type Request } from "./api";

const fmt = (iso: string) => new Date(iso).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" });
const show = (s: Pick<Setting, "type" | "unit">, v: Value) =>
  s.type === "boolean" ? (v ? "On" : "Off")
  : s.type === "string_list" ? (v as string[]).join(", ")
  : `${v}${s.unit ? ` ${s.unit}` : ""}`;

/**
 * App settings that change how the borrower app behaves. Making the app safer
 * applies at once; making it less safe is a request a second admin approves.
 * Changes reach the app within about a minute.
 */
export default function SettingsPage() {
  const [state, setState] = useState<State | null>(null);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState<string | null>(null);

  const refresh = () => load().then((s) => { setState(s); setError(""); }).catch((e) => setError(e.message));
  useEffect(() => { refresh(); }, []);

  if (error && !state) return <main className="shell"><p className="fatal" role="alert">{error}</p></main>;
  if (!state) return <main className="shell"><p className="muted">Loading app settings…</p></main>;

  const groups = [...new Set(state.settings.map((s) => s.group))];
  const waiting = (key: string) => state.requests.find((r) => r.key === key && r.status === "pending");
  const byKey = (key: string) => state.settings.find((s) => s.key === key);
  const closed = state.requests.filter((r) => r.status !== "pending");

  return (
    <main className="shell">
      <header className="page-head">
        <h1>App settings</h1>
        <p className="muted">How the borrower app behaves. Changes reach the app within a minute.
          Making it safer applies at once; making it less safe needs a second admin.</p>
      </header>
      {error && <p className="fatal" role="alert">{error}</p>}

      {groups.map((g) => (
        <section key={g} className="history">
          <h2>{g}</h2>
          <ul className="board">
            {state.settings.filter((s) => s.group === g).map((s) => {
              const req = waiting(s.key);
              return (
                <li key={s.key} className="breaker on">
                  <div className="row">
                    <div className="text">
                      <h2>{s.label}</h2>
                      <p>{s.description}</p>
                      <p className="muted">Now: <strong>{show(s, s.value)}</strong>
                        {s.min !== null && s.max !== null && <> · allowed {s.min}–{s.max}</>}
                        {s.safer && <> · safer when {s.safer === "lower" ? "lower" : s.safer === "higher" ? "higher" : s.safer === "true" ? "on" : "off"}</>}
                        {s.updated_by && <> · last changed by {s.updated_by}, {fmt(s.updated_at)}</>}</p>
                    </div>
                    {state.can.change && !req && editing !== s.key &&
                      <button className="ghost" onClick={() => setEditing(s.key)}>Change</button>}
                  </div>
                  {editing === s.key &&
                    <Edit setting={s} onCancel={() => setEditing(null)}
                      onSaved={(next) => { setState(next); setEditing(null); }} />}
                  {req && <Waiting setting={s} req={req} canApprove={state.can.approve}
                    onDone={(next) => setState(next)} />}
                </li>
              );
            })}
          </ul>
        </section>
      ))}

      {closed.length > 0 && (
        <section className="history">
          <h2>Requests (last 30 days)</h2>
          <ul>
            {closed.map((r) => {
              const s = byKey(r.key);
              return (
                <li key={r.id}>
                  <p><strong>{s?.label ?? r.key}</strong> → {s ? show(s, r.new_value) : JSON.stringify(r.new_value)}: {r.status}
                    {r.checker && <> by {r.checker}</>}{r.decision_note && <> — {r.decision_note}</>}</p>
                  <p className="muted">Asked by {r.maker}, {fmt(r.created_at)}: {r.reason}</p>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      <section className="history">
        <h2>Change history</h2>
        {state.history.length === 0 ? <p className="muted">No changes yet.</p> : (
          <ul>
            {state.history.map((h) => {
              const s = byKey(h.key);
              return (
                <li key={h.id}>
                  <p><strong>{s?.label ?? h.key}</strong>: {s ? show(s, h.old_value) : String(h.old_value)} → {s ? show(s, h.new_value) : String(h.new_value)}
                    {" "}by {h.actor}{h.requested_by && <> (asked by {h.requested_by})</>}, {fmt(h.changed_at)}</p>
                  {h.reason && <p className="muted">{h.reason}</p>}
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </main>
  );
}

function Edit({ setting: s, onCancel, onSaved }: { setting: Setting; onCancel: () => void; onSaved: (s: State) => void }) {
  const [raw, setRaw] = useState(() =>
    s.type === "string_list" ? (s.value as string[]).join("\n") : String(s.value));
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const value: Value | null =
    s.type === "boolean" ? raw === "true"
    : s.type === "integer" ? (/^-?\d+$/.test(raw.trim()) ? Number(raw.trim()) : null)
    : s.type === "string_list" ? raw.split("\n").map((x) => x.trim()).filter(Boolean)
    : raw;
  const outOfRange = s.type === "integer" && value !== null &&
    ((s.min !== null && (value as number) < s.min) || (s.max !== null && (value as number) > s.max));
  const unchanged = value !== null && JSON.stringify(value) === JSON.stringify(s.value);
  const needsApproval = value !== null && loosens(s, value);

  const submit = async () => {
    if (value === null || outOfRange || unchanged) return;
    setBusy(true); setError("");
    try { onSaved(await save(s, value, reason.trim())); }
    catch (e) { setError(e instanceof Error ? e.message : "Could not save"); }
    finally { setBusy(false); }
  };

  return (
    <div className="confirm">
      <label>New value
        {s.type === "boolean" ? (
          <select value={raw} onChange={(e) => setRaw(e.target.value)}>
            <option value="true">On</option><option value="false">Off</option>
          </select>
        ) : s.choices ? (
          <select value={raw} onChange={(e) => setRaw(e.target.value)}>
            {s.choices.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        ) : s.type === "string_list" ? (
          <textarea rows={8} value={raw} onChange={(e) => setRaw(e.target.value)} aria-describedby={`${s.key}-hint`} />
        ) : (
          <input inputMode="numeric" value={raw} onChange={(e) => setRaw(e.target.value)} aria-describedby={`${s.key}-hint`} />
        )}
      </label>
      <p id={`${s.key}-hint`} className="muted">
        {s.type === "string_list" ? "One per line." : s.type === "integer" ? `${s.min}–${s.max}${s.unit ? ` ${s.unit}` : ""}.` : ""}
      </p>
      {outOfRange && <p className="fatal" role="alert">Must be between {s.min} and {s.max}.</p>}
      {needsApproval && <p className="consequence">This makes the app less safe, so a second admin must approve it before it applies.</p>}
      <label>Reason<textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} /></label>
      {error && <p className="fatal" role="alert">{error}</p>}
      <div className="actions">
        <button onClick={onCancel} disabled={busy}>Cancel</button>
        <button className="primary" onClick={submit}
          disabled={busy || value === null || outOfRange || unchanged || reason.trim().length < MIN_REASON}>
          {busy ? "Saving…" : needsApproval ? "Ask for approval" : "Save"}
        </button>
      </div>
    </div>
  );
}

function Waiting({ setting: s, req, canApprove, onDone }: {
  setting: Setting; req: Request; canApprove: boolean; onDone: (s: State) => void;
}) {
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const act = async (op: "approve" | "reject" | "withdraw") => {
    setBusy(true); setError("");
    try { onDone(await decide(op, req, note.trim() || undefined)); }
    catch (e) { setError(e instanceof Error ? e.message : "Could not save"); }
    finally { setBusy(false); }
  };
  return (
    <div className="confirm">
      <p className="consequence">{req.mine ? "You asked" : `${req.maker} asked`} to change this to{" "}
        <strong>{show(s, req.new_value)}</strong>: “{req.reason}”. It stays at {show(s, s.value)} until a different admin approves
        (expires {fmt(req.expires_at)}).</p>
      {error && <p className="fatal" role="alert">{error}</p>}
      {req.mine ? (
        <div className="actions"><button onClick={() => act("withdraw")} disabled={busy}>Withdraw</button></div>
      ) : canApprove ? (
        <>
          <label>Note (needed to reject)<textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} /></label>
          <div className="actions">
            <button onClick={() => act("reject")} disabled={busy || note.trim().length < MIN_REASON}>Reject</button>
            <button className="primary" onClick={() => act("approve")} disabled={busy}>Approve</button>
          </div>
        </>
      ) : <p className="muted">Waiting for an admin who can approve settings changes.</p>}
    </div>
  );
}
