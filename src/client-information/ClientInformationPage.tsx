import { useState } from "react";
import { MIN_REASON } from "../../api/_lib/checks";
import { load, loosens, save, CLIENT_INFORMATION, type Setting, type State } from "../settings/api";
import { settingsHistory } from "../settings/SettingsPage";
import { show, STAGE_LABEL } from "../settings/show";
import History from "../shared/History";
import { useLoad } from "../shared/useLoad";
import List from "../ui/List";
import Page, { Pending, WaitingNote, useTab } from "../ui/Page";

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
    <ul className="bullets">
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
  const { data: state, setData, error, reload } = useLoad(load);
  if (!state) return <Pending id="client-information" error={error} retry={reload} />;
  return <ClientInformation state={state} onState={setData} />;
}

export function ClientInformation({ state, onState, tab: asked, initiallyOpen = null }: { state: State; onState: (s: State) => void; tab?: string; initiallyOpen?: string | null }) {
  const here = useTab("client-information");
  const tab = asked ?? here;
  const items = state.settings.filter((s) => s.group === CLIENT_INFORMATION).sort((a, b) => rank(a) - rank(b));
  const waiting = (key: string) => state.requests.find((r) => r.key === key && r.status === "pending");
  return (
    <Page id="client-information" tab={tab}>
      {tab === "items" && <>
        <div className="status"><Summary items={items} /></div>
        <List id="client-information" label="Items" items={items} rowKey={(s) => s.key} open={initiallyOpen} empty="No items."
          columns={[
            { key: "label", label: "Item", sort: (s) => s.label, cell: (s) => <strong>{s.label}</strong> },
            { key: "value", label: "Banks see it", sort: (s) => STAGES.indexOf(s.value as (typeof STAGES)[number]), cell: (s) => <>{show(s, s.value)}{waiting(s.key) && <> <span className="pill warn">Change waiting</span></>}</> },
            { key: "who", label: "Which banks", cell: (s) => WHAT[s.value as (typeof STAGES)[number]] },
          ]}
          expand={(s, close) => { const w = waiting(s.key);
            return w ? <WaitingNote id={w.id}>{w.mine ? "You" : w.maker} asked to change this to “{show(s, w.new_value)}”. It stays “{show(s, s.value)}” until a second admin approves.</WaitingNote>
              : <ItemForm s={s} can={state.can.change} onCancel={close} onSaved={(n) => { onState(n); close(); }} />; }} />
        <p className="hint" style={{ marginTop: 16 }}>New requests follow a change within about ten minutes. Requests already posted keep what the client agreed to.</p>
      </>}
      {tab === "history" && <History id="client-information-history" items={settingsHistory(state, items)} />}
    </Page>
  );
}

function ItemForm({ s, can, onCancel, onSaved }: { s: Setting; can: boolean; onCancel: () => void; onSaved: (n: State) => void }) {
  const [to, setTo] = useState(String(s.value));
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const asks = loosens(s, to), changed = to !== s.value;
  return (
    <form className="confirm" onSubmit={async (e) => { e.preventDefault(); setBusy(true); setError("");
      try { onSaved(await save(s, to, reason.trim())); } catch (x) { setError(x instanceof Error ? x.message : "Could not save"); setBusy(false); } }}>
      <fieldset disabled={!can || busy}>
        <legend className="sr-only">When banks see the client's {low(s)}</legend>
        {STAGES.map((stage) => (
          <label key={stage} className="choice"><input type="radio" name={s.key} value={stage} checked={to === stage} onChange={() => { setError(""); setTo(stage); }} />
            <span>{STAGE_LABEL[stage]}<small>{WHAT[stage]}</small></span></label>
        ))}
      </fieldset>
      {!can && <p className="hint">You can see this but not change it.</p>}
      {changed && <>
        <p className="consequence">{asks
          ? `Banks would see the client's ${low(s)} earlier, so a second admin must approve it before it applies.`
          : `Banks will see the client's ${low(s)} later. This applies at once, and stops it being sent for requests already posted if it hasn't left yet.`}</p>
        {to === "posted" && s.key.endsWith("document_number") &&
          <p className="consequence">An ID number shown to every bank, including those that never bid, is hard to justify under the Data Protection Act. Take advice first.</p>}
        <label htmlFor={`why-${s.key}`}>Reason</label>
        <textarea id={`why-${s.key}`} rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />
        <p className="hint">At least {MIN_REASON} characters.</p>
      </>}
      {error && <p className="err" role="alert">{error}</p>}
      {changed && <div className="actions">
        <button type="button" onClick={onCancel} disabled={busy}>Cancel</button>
        <button type="submit" className="primary" disabled={busy || reason.trim().length < MIN_REASON}>{busy ? "Saving…" : asks ? "Ask for approval" : "Save"}</button>
      </div>}
    </form>
  );
}
