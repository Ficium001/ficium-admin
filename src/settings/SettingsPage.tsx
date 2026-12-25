import { useState } from "react";
import { MIN_REASON } from "../../api/_lib/checks";
import { when } from "../shared/Decide";
import History, { type Entry } from "../shared/History";
import { useLoad } from "../shared/useLoad";
import List, { optionsFrom } from "../ui/List";
import Page, { Facts, Pending, WaitingNote, useTab } from "../ui/Page";
import { load, save, loosens, CLIENT_INFORMATION, type State, type Setting, type Value } from "./api";
import { show } from "./show";

/**
 * App settings that change how the borrower app behaves. Making the app safer
 * applies at once; making it less safe is a request a second admin approves.
 * Changes reach the app within about a minute.
 */
export default function SettingsPage() {
  const tab = useTab("settings");
  const { data: state, setData, error, reload } = useLoad(load);
  if (!state) return <Pending id="settings" error={error} retry={reload} />;
  const list = state.settings.filter((s) => s.group !== CLIENT_INFORMATION);
  const waiting = (key: string) => state.requests.find((r) => r.key === key && r.status === "pending");
  return (
    <Page id="settings" tab={tab}>
      {tab === "settings" && <List id="settings" label="App settings" items={list} rowKey={(s) => s.key} empty="No settings." pageSize={50}
        search={(s) => `${s.label} ${s.description} ${s.key} ${s.group}`} searchHint="Search settings"
        filters={[{ key: "group", label: "Area", options: optionsFrom(list, (s) => s.group), test: (s, v) => s.group === v }]}
        columns={[
          { key: "label", label: "Setting", sort: (s) => s.label, cell: (s) => <><strong>{s.label}</strong><span className="sub">{s.description}</span></> },
          { key: "group", label: "Area", sort: (s) => s.group, cell: (s) => s.group },
          { key: "value", label: "Now", cell: (s) => <>{show(s, s.value)}{waiting(s.key) && <> <span className="pill warn">Change waiting</span></>}</> },
        ]}
        expand={(s, close) => { const w = waiting(s.key); return <div className="stack">
          <Facts rows={[
            ["Allowed", s.min !== null && s.max !== null ? `${s.min} to ${s.max}${s.unit ? ` ${s.unit}` : ""}` : null],
            ["Safer when", s.safer ? (s.safer === "lower" ? "Lower" : s.safer === "higher" ? "Higher" : s.safer === "true" ? "On" : s.safer === "false" ? "Off" : "Nearer the first choice") : null],
            ["Last changed", s.updated_by ? `${s.updated_by}, ${when(s.updated_at)}` : "Never"],
          ]} />
          {w ? <WaitingNote id={w.id} /> : state.can.change ? <Edit setting={s} onCancel={close} onSaved={(n) => { setData(n); close(); }} /> : <p className="hint">You can see settings but not change them.</p>}
        </div>; }} />}
      {tab === "history" && <History id="settings-history" items={settingsHistory(state, list)} />}
    </Page>
  );
}

/** Requests that were decided, and changes that needed nobody, for some of the settings. */
export function settingsHistory(state: State, of: Setting[]): Entry[] {
  const at = (key: string) => of.find((s) => s.key === key);
  return [
    ...state.requests.flatMap((r) => { const s = at(r.key); return r.status === "pending" || !s ? [] : [{ id: r.id, title: `${s.label}: ${show(s, r.new_value)}`, outcome: r.status,
      by: r.checker, asked: r.maker, when: r.decided_at ?? r.created_at, reason: r.reason, note: r.decision_note }]; }),
    ...state.history.flatMap((h) => { const s = at(h.key); return !s ? [] : [{ id: `c${h.id}`, title: `${s.label}: ${show(s, h.old_value)} to ${show(s, h.new_value)}`, outcome: "changed",
      by: h.actor, asked: h.requested_by, when: h.changed_at, reason: h.reason }]; }),
  ];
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
        ) : s.type === "string" ? (
          <textarea rows={3} maxLength={500} value={raw} onChange={(e) => setRaw(e.target.value)} aria-describedby={`${s.key}-hint`} />
        ) : (
          <input inputMode="numeric" value={raw} onChange={(e) => setRaw(e.target.value)} aria-describedby={`${s.key}-hint`} />
        )}
      </label>
      <p id={`${s.key}-hint`} className="muted">
        {s.type === "string_list" ? "One per line." : s.type === "integer" ? `${s.min}–${s.max}${s.unit ? ` ${s.unit}` : ""}.` : ""}
      </p>
      {outOfRange && <p className="fatal" role="alert">Must be between {s.min} and {s.max}.</p>}
      {needsApproval && <p className="consequence">{s.group === "Alerts" ? "Clients would no longer be emailed about this" : "This makes the app less safe"}, so a second admin must approve it before it applies.</p>}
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
