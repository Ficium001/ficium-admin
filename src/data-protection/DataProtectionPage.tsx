/**
 * Data protection (app site, under Customers): requests from people about their personal data,
 * each with a deadline one month from receipt and a timeline of what was done, and the
 * retention schedule (how long each kind of data is kept and how it is deleted).
 */
import { useEffect, useState } from "react";
import List, { optionsFrom } from "../ui/List";
import Page, { Facts, Pending, useTab } from "../ui/Page";
import { load, logRequest, act, saveRetention, type Action, type Kind, type Channel, type NewRequest, type Request, type Retention, type View } from "./api";

const MIN = 10;
const KIND: Record<Kind, string> = {
  access: "Copy of their data", correction: "Correct their data", erasure: "Delete their data", restriction: "Limit how it is used",
  objection: "Object to how it is used", automated_decision: "Question an automated decision", withdraw_consent: "Withdraw consent",
};
const CHANNEL: Record<Channel, string> = { email: "Email", app: "In the app", letter: "Letter", phone: "Phone", in_person: "In person", other: "Other" };
const STATUS: Record<Request["status"], { text: string; pill: "" | "ok" | "warn" | "danger" }> = {
  received: { text: "Received", pill: "" }, in_progress: { text: "In progress", pill: "" },
  completed: { text: "Completed", pill: "ok" }, refused: { text: "Refused", pill: "warn" }, withdrawn: { text: "Withdrawn", pill: "" },
};
const DAY = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const fmtDay = (iso: string | null) => (iso ? DAY.format(new Date(`${iso.slice(0, 10)}T00:00:00Z`)) : "—");
const fmtWhen = (iso: string) => new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

export function deadline(r: Request): { text: string; pill: "" | "ok" | "warn" | "danger" } {
  const d = r.days_left;
  if (d == null) return { text: `Closed ${fmtDay(r.closed_on)}`, pill: "" };
  if (d < 0) return { text: `Overdue by ${-d} day${d === -1 ? "" : "s"}`, pill: "danger" };
  if (d === 0) return { text: "Due today", pill: "danger" };
  if (d <= 7) return { text: `Due in ${d} day${d === 1 ? "" : "s"}`, pill: "warn" };
  return { text: `Due in ${d} days`, pill: "ok" };
}

export function summary(v: View): { text: string; tone: "ok" | "warn" | "danger" | "" } {
  const overdue = v.open.filter((r) => (r.days_left ?? 1) < 0).length;
  const soon = v.open.filter((r) => r.days_left != null && r.days_left >= 0 && r.days_left <= 7).length;
  const undecided = v.retention.filter((t) => !t.decided).length;
  const tail = undecided ? ` ${undecided} kind${undecided === 1 ? "" : "s"} of data still ${undecided === 1 ? "has" : "have"} no decided retention period.` : "";
  if (overdue) return { tone: "danger", text: `${overdue} request${overdue === 1 ? " is" : "s are"} past the one-month deadline.${tail}` };
  if (soon) return { tone: "warn", text: `${soon} request${soon === 1 ? " is" : "s are"} due within 7 days.${tail}` };
  if (v.open.length) return { tone: undecided ? "warn" : "ok", text: `${v.open.length} open, none due within 7 days.${tail}` };
  return { tone: undecided ? "warn" : "ok", text: `No open requests.${tail}` };
}

export default function DataProtectionPage() {
  const [view, setView] = useState<View | null>(null);
  const [error, setError] = useState("");
  useEffect(() => { load().then(setView).catch((e) => setError((e as Error).message)); }, []);
  if (!view) return <Pending id="privacy" error={error} />;
  return <DataProtectionView view={view} onChange={setView} />;
}

const state = (t: Retention) => (!t.decided ? { text: "Not decided", pill: "warn" } : t.enforced ? { text: "Enforced", pill: "ok" } : { text: "Decided, not automated", pill: "" });

/** The page for a loaded state. Calls go through the api module; rendering needs none. */
export function DataProtectionView({ view, onChange, initiallyOpen = null, tab: asked }: { view: View; onChange: (v: View) => void; initiallyOpen?: string | null; tab?: string }) {
  const here = useTab("privacy");
  const tab = asked ?? here;
  const [logging, setLogging] = useState(false);
  const [openId, setOpenId] = useState<string | null>(initiallyOpen);
  const top = summary(view);
  const kinds = (l: Request[]) => optionsFrom(l, (r) => r.kind, (v) => KIND[v as Kind]);
  return (
    <Page id="privacy" tab={tab} counts={{ open: view.open.length }}
      actions={view.can_manage && !logging && <button type="button" className="primary" onClick={() => setLogging(true)}>Log a request</button>}>
      {logging && <LogForm today={view.today} onCancel={() => setLogging(false)}
        onSave={async (n) => { const v = await logRequest(n); onChange(v); setLogging(false); setOpenId(v.open.find((r) => r.requester === n.requester.trim())?.id ?? null); }} />}
      {tab === "open" && <>
        <p className={`status ${top.tone}`} role={top.tone === "danger" ? "alert" : "status"}><strong>{top.text}</strong></p>
        <List id="dp-open" label="Open requests" items={view.open} rowKey={(r) => r.id} open={openId}
          empty="No open requests. Log each one the day it arrives, so the deadline starts from the right date."
          search={(r) => [r.ref, r.requester, r.contact, r.summary, r.owner].join(" ")} searchHint="Search by person or reference"
          filters={[
            { key: "kind", label: "Asking to", options: kinds(view.open), test: (r, v) => r.kind === v },
            { key: "id", label: "Identity", options: [{ value: "yes", label: "Checked" }, { value: "no", label: "Not checked" }], test: (r, v) => !!r.identity_verified_on === (v === "yes") },
          ]}
          tone={(r) => (deadline(r).pill === "danger" ? "danger" : undefined)}
          columns={[
            { key: "kind", label: "Request", sort: (r) => KIND[r.kind], cell: (r) => <><strong>{KIND[r.kind]}</strong><span className="sub">{r.ref}</span></> },
            { key: "who", label: "From", sort: (r) => r.requester, cell: (r) => <>{r.requester}<span className="sub">{CHANNEL[r.channel]}, received {fmtDay(r.received_on)}</span></> },
            { key: "due", label: "Deadline", sort: (r) => r.due_on, cell: (r) => { const due = deadline(r); return <span className={`pill ${due.pill}`}>{due.text}</span>; } },
            { key: "id", label: "Identity", sort: (r) => (r.identity_verified_on ? 1 : 0), cell: (r) => <span className={`pill ${r.identity_verified_on ? "ok" : "warn"}`}>{r.identity_verified_on ? "Identity checked" : "Identity not checked"}</span> },
            { key: "status", label: "Status", sort: (r) => r.status, cell: (r) => STATUS[r.status].text },
          ]}
          expand={(r) => <RequestBody r={r} view={view} onChange={onChange} />} />
      </>}
      {tab === "closed" && <List id="dp-closed" label="Closed requests" items={view.closed} rowKey={(r) => r.id} empty="No closed requests." initialSort={{ key: "closed", dir: "desc" }}
        search={(r) => [r.ref, r.requester, r.outcome, r.closed_by].join(" ")} searchHint="Search by person or outcome"
        filters={[
          { key: "kind", label: "Asked to", options: kinds(view.closed), test: (r, v) => r.kind === v },
          { key: "status", label: "Outcome", options: optionsFrom(view.closed, (r) => r.status, (v) => STATUS[v as Request["status"]].text), test: (r, v) => r.status === v },
        ]}
        columns={[
          { key: "kind", label: "Request", sort: (r) => KIND[r.kind], cell: (r) => <><strong>{KIND[r.kind]}</strong><span className="sub">{r.ref}, {r.requester}</span></> },
          { key: "status", label: "Outcome", sort: (r) => r.status, cell: (r) => <><span className={`pill ${STATUS[r.status].pill}`}>{STATUS[r.status].text}</span>{r.outcome && <span className="sub">{r.outcome}</span>}</> },
          { key: "closed", label: "Closed", sort: (r) => r.closed_on, cell: (r) => <>{fmtDay(r.closed_on)}<span className="sub">{r.closed_by}</span></> },
          { key: "time", label: "Deadline", sort: (r) => (r.closed_on && r.closed_on <= r.due_on ? 1 : 0), cell: (r) => (r.closed_on && r.closed_on <= r.due_on ? "On time" : "Late") },
        ]}
        expand={(r) => <RequestBody r={r} view={{ ...view, can_manage: false }} onChange={onChange} />} />}
      {tab === "retention" && <>
        <p className="muted" style={{ marginBottom: 16 }}>How long each kind of data is kept, why, and how it is deleted. "Not decided" is a gap to close before a bank's risk review.</p>
        <List id="retention" label="Retention schedule" items={view.retention} rowKey={(t) => t.key} empty="Nothing recorded."
          search={(t) => [t.data, t.where_kept, t.kept_for, t.basis].join(" ")} searchHint="Search kinds of data"
          filters={[{ key: "state", label: "State", options: optionsFrom(view.retention, (t) => state(t).text), test: (t, v) => state(t).text === v }]}
          columns={[
            { key: "data", label: "Data", sort: (t) => t.data, cell: (t) => <><strong>{t.data}</strong><span className="sub">{t.where_kept}</span></> },
            { key: "state", label: "State", sort: (t) => state(t).text, cell: (t) => <span className={`pill ${state(t).pill}`}>{state(t).text}</span> },
            { key: "kept", label: "Kept for", sort: (t) => t.kept_for, cell: (t) => <>{t.kept_for}<span className="sub">{t.basis}</span></> },
            { key: "how", label: "How it is deleted", cell: (t) => t.how_deleted },
          ]}
          expand={view.can_manage ? (t, close) => <RetentionForm t={t} onCancel={close} onSave={async (n, reason) => { onChange(await saveRetention(n, reason)); close(); }} /> : undefined} />
      </>}
    </Page>
  );
}

function RequestBody({ r, view, onChange }: { r: Request; view: View; onChange: (v: View) => void }) {
  return (
    <div className="stack">
      <p>{r.summary}</p>
      <Facts rows={[["Contact", r.contact], ["Borrower", r.client_id ? <a href={`#clients/${r.client_id}`}>Open the borrower</a> : null], ["Owner", r.owner ?? "Nobody"], ["Due", fmtDay(r.due_on)]]} />
      <ol className="timeline" aria-label="What was done">
        {r.events.map((e, i) => <li key={i}><time>{fmtWhen(e.at)}</time> <span className="muted">{e.by}</span><br />{e.text}</li>)}
      </ol>
      {view.can_manage && <Actions r={r} canClose={view.can_close} today={view.today} onChange={onChange} />}
    </div>
  );
}

const NEEDS_TEXT: Partial<Record<Action, string>> = {
  note: "Note", verify_identity: "How the identity was checked", complete: "What was sent, changed or deleted",
  refuse: "Why it is refused, and how the person was told", withdraw: "How the person withdrew it",
};

function Actions({ r, canClose, today, onChange }: { r: Request; canClose: boolean; today: string; onChange: (v: View) => void }) {
  const [action, setAction] = useState<Action | null>(null);
  const [text, setText] = useState("");
  const [date, setDate] = useState(today);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const needsIdentity = !r.identity_verified_on && r.kind !== "withdraw_consent";
  const run = async (a: Action) => {
    setBusy(true); setErr("");
    try { onChange(await act(r, a, text, a === "verify_identity" ? date : "")); setAction(null); setText(""); }
    catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  const choose = (a: Action) => { setErr(""); setText(""); if (NEEDS_TEXT[a]) setAction(a); else void run(a); };
  const minText = action === "note" ? 1 : action === "verify_identity" ? 3 : MIN;
  return (
    <div className="stack">
      {!action && <div className="actions left">
        {needsIdentity && <button type="button" className="primary" disabled={busy} onClick={() => choose("verify_identity")}>Record identity check</button>}
        {r.status === "received" && !needsIdentity && <button type="button" className="primary" disabled={busy} onClick={() => choose("start")}>Start work</button>}
        <button type="button" className="ghost" disabled={busy} onClick={() => choose("note")}>Add a note</button>
        {!r.mine && <button type="button" className="ghost" disabled={busy} onClick={() => choose("take")}>Take it over</button>}
        {canClose && !needsIdentity && <button type="button" className="ghost" disabled={busy} onClick={() => choose("complete")}>Complete…</button>}
        {canClose && <button type="button" className="ghost" disabled={busy} onClick={() => choose("refuse")}>Refuse…</button>}
        <button type="button" className="ghost" disabled={busy} onClick={() => choose("withdraw")}>Withdrawn…</button>
      </div>}
      {!canClose && !action && <p className="hint">Only compliance can complete or refuse a request.</p>}
      {action && (
        <div className={`confirm ${action === "refuse" ? "grave" : ""}`}>
          <label htmlFor={`dp-text-${r.id}`}>{NEEDS_TEXT[action]}</label>
          <textarea id={`dp-text-${r.id}`} rows={3} maxLength={2000} value={text} onChange={(e) => setText(e.target.value)} />
          {action === "verify_identity" && <div className="fld"><label htmlFor={`dp-date-${r.id}`}>Checked on</label>
            <input id={`dp-date-${r.id}`} type="date" max={today} value={date} onChange={(e) => setDate(e.target.value)} /></div>}
          {(action === "complete" || action === "refuse") && <p className="consequence">This closes the request. It cannot be reopened; log a new one if the person comes back.</p>}
          <div className="actions">
            <button type="button" className="ghost" disabled={busy} onClick={() => setAction(null)}>Cancel</button>
            <button type="button" className={action === "refuse" ? "primary destructive" : "primary"} disabled={busy || text.trim().length < minText}
              onClick={() => run(action)}>{busy ? "Saving…" : action === "complete" ? "Complete" : action === "refuse" ? "Refuse" : action === "withdraw" ? "Mark withdrawn" : "Save"}</button>
          </div>
        </div>
      )}
      {err && <p className="err" role="alert">{err}</p>}
    </div>
  );
}

const blank: NewRequest = { kind: "", requester: "", contact: "", client_id: "", channel: "", summary: "", received_on: "" };

function LogForm({ today, onCancel, onSave }: { today: string; onCancel: () => void; onSave: (n: NewRequest) => Promise<void> }) {
  const [n, setN] = useState<NewRequest>({ ...blank, received_on: today });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const set = (k: keyof NewRequest) => (e: { target: { value: string } }) => setN({ ...n, [k]: e.target.value });
  const ready = n.kind && n.channel && n.requester.trim() && n.contact.trim() && n.summary.trim().length >= MIN && n.received_on;
  return (
    <section className="panel form" aria-labelledby="dp-log">
      <h2 id="dp-log">Log a request</h2>
      <div className="two">
        <div className="fld"><label htmlFor="dp-kind">They are asking to</label>
          <select id="dp-kind" value={n.kind} onChange={set("kind")}><option value="">Choose…</option>
            {(Object.keys(KIND) as Kind[]).map((k) => <option key={k} value={k}>{KIND[k]}</option>)}</select></div>
        <div className="fld"><label htmlFor="dp-channel">Arrived by</label>
          <select id="dp-channel" value={n.channel} onChange={set("channel")}><option value="">Choose…</option>
            {(Object.keys(CHANNEL) as Channel[]).map((k) => <option key={k} value={k}>{CHANNEL[k]}</option>)}</select></div>
        <div className="fld"><label htmlFor="dp-received">Received on</label>
          <input id="dp-received" type="date" max={today} value={n.received_on} onChange={set("received_on")} aria-describedby="dp-received-h" />
          <p className="hint" id="dp-received-h">The deadline is one month from this date.</p></div>
      </div>
      <div className="two">
        <div className="fld"><label htmlFor="dp-requester">Name</label><input id="dp-requester" maxLength={120} value={n.requester} onChange={set("requester")} /></div>
        <div className="fld"><label htmlFor="dp-contact">Email or phone</label><input id="dp-contact" maxLength={200} value={n.contact} onChange={set("contact")} /></div>
        <div className="fld"><label htmlFor="dp-client">Borrower id, if a borrower</label>
          <input id="dp-client" maxLength={36} value={n.client_id} onChange={set("client_id")} aria-describedby="dp-client-h" />
          <p className="hint" id="dp-client-h">Copy it from Borrowers. Leave empty if they are not one.</p></div>
      </div>
      <div className="fld"><label htmlFor="dp-summary">What they asked for</label>
        <textarea id="dp-summary" rows={3} maxLength={2000} value={n.summary} onChange={set("summary")} /></div>
      {err && <p className="err" role="alert">{err}</p>}
      <div className="actions">
        <button type="button" className="ghost" disabled={busy} onClick={onCancel}>Cancel</button>
        <button type="button" className="primary" disabled={busy || !ready} onClick={async () => {
          setBusy(true); setErr("");
          try { await onSave(n); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
        }}>{busy ? "Logging…" : "Log request"}</button>
      </div>
    </section>
  );
}

function RetentionForm({ t, onCancel, onSave }: { t: Retention; onCancel: () => void; onSave: (t: Retention, reason: string) => Promise<void> }) {
  const [d, setD] = useState<Retention>(t);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const set = (k: "data" | "where_kept" | "kept_for" | "basis" | "how_deleted") => (e: { target: { value: string } }) => setD({ ...d, [k]: e.target.value });
  const id = (k: string) => `ret-${t.key}-${k}`;
  return (
    <div className="form">
      <div className="two">
        <div className="fld"><label htmlFor={id("data")}>Data</label><input id={id("data")} maxLength={200} value={d.data} onChange={set("data")} /></div>
        <div className="fld"><label htmlFor={id("where")}>Where it is kept</label><input id={id("where")} maxLength={200} value={d.where_kept} onChange={set("where_kept")} /></div>
        <div className="fld"><label htmlFor={id("kept")}>Kept for</label><input id={id("kept")} maxLength={200} value={d.kept_for} onChange={set("kept_for")} /></div>
      </div>
      <div className="two">
        <div className="fld"><label htmlFor={id("basis")}>Why</label><textarea id={id("basis")} rows={2} maxLength={400} value={d.basis} onChange={set("basis")} /></div>
        <div className="fld"><label htmlFor={id("how")}>How it is deleted</label><textarea id={id("how")} rows={2} maxLength={400} value={d.how_deleted} onChange={set("how_deleted")} /></div>
      </div>
      <div className="actions left">
        <label className="check"><input type="checkbox" checked={d.decided} onChange={(e) => setD({ ...d, decided: e.target.checked })} /> The period is decided</label>
        <label className="check"><input type="checkbox" checked={d.enforced} onChange={(e) => setD({ ...d, enforced: e.target.checked })} /> The system deletes it by itself</label>
      </div>
      <div className="fld"><label htmlFor={id("reason")}>Reason for this change</label>
        <textarea id={id("reason")} rows={2} maxLength={2000} value={reason} onChange={(e) => setReason(e.target.value)} /></div>
      {err && <p className="err" role="alert">{err}</p>}
      <div className="actions">
        <button type="button" className="ghost" disabled={busy} onClick={onCancel}>Cancel</button>
        <button type="button" className="primary" disabled={busy || reason.trim().length < MIN} onClick={async () => {
          setBusy(true); setErr("");
          try { await onSave(d, reason.trim()); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
        }}>{busy ? "Saving…" : "Save"}</button>
      </div>
    </div>
  );
}
