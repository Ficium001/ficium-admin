/**
 * Complaints and cases (app site, under Customers): every complaint, problem, question or piece of
 * feedback from a borrower, with deadlines from Ficium's own targets, an owner and a timeline.
 * Complaints are decided by compliance (upheld or not, with redress) and feed the complaints
 * register a bank's risk review will ask for.
 *
 * Requests clients send from the app wait under "From the app" until somebody takes one: it is then a case like any
 * other, and what is written to the client from here shows in the app.
 */
import { useEffect, useState } from "react";
import List, { optionsFrom } from "../ui/List";
import Page, { Facts, Pending, useTab } from "../ui/Page";
import { DocumentForm, DocumentRequests, DOC_TYPE } from "./documents";
import { load, openCase, act, saveTarget, take, reply, fresh, type HelpRequest, type Action, type Case, type Category, type Channel, type Kind, type NewCase, type Target, type Upheld, type View } from "./api";

const KIND: Record<Kind, string> = { complaint: "Complaint", problem: "Problem", question: "Question", feedback: "Feedback" };
const CATEGORY: Record<Category, string> = {
  kyc: "Identity checks", request: "Their request", bids: "Bids", deal: "Deal after acceptance", document: "A document sent by mistake", account: "Account and sign-in",
  app: "The app", fees: "Fees", privacy: "Privacy", conduct: "A bank's or staff conduct", other: "Other",
};
const CHANNEL: Record<Channel, string> = { email: "Email", app: "In the app", phone: "Phone", letter: "Letter", in_person: "In person", social: "Social media", other: "Other" };
const UPHELD: Record<Upheld, string> = { upheld: "Upheld", partly: "Partly upheld", not_upheld: "Not upheld" };

const WHEN = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Indian/Mauritius" });
const DAY = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const when = (iso: string | null) => (iso ? WHEN.format(new Date(iso)) : "—");
const day = (iso: string | null) => (iso ? DAY.format(new Date(`${iso.slice(0, 10)}T00:00:00Z`)) : "—");
const localNow = (now: string) => new Date(Date.parse(now) + 4 * 3_600_000).toISOString().slice(0, 16);
const fromLocal = (v: string) => (v ? new Date(`${v}:00+04:00`).toISOString() : "");
const pct = (a: number, b: number) => (b > 0 ? `${Math.round((a / b) * 100)}%` : "—");

export function deadline(c: Case): { text: string; pill: "" | "ok" | "warn" | "danger" } {
  if (c.ack_overdue) return { text: "Not acknowledged in time", pill: "danger" };
  const d = c.days_left;
  if (d == null) return { text: c.on_time ? "Answered on time" : "Answered late", pill: c.on_time ? "ok" : "warn" };
  if (d < 0) return { text: `Answer overdue by ${-d} day${d === -1 ? "" : "s"}`, pill: "danger" };
  if (d === 0) return { text: "Answer due today", pill: "danger" };
  if (d <= 3) return { text: `Answer due in ${d} day${d === 1 ? "" : "s"}`, pill: "warn" };
  return { text: `Answer due in ${d} days`, pill: "ok" };
}

export function summary(v: View): { text: string; tone: "ok" | "warn" | "danger" } {
  const late = v.open.filter((c) => c.ack_overdue || (c.days_left ?? 1) < 0).length;
  const soon = v.open.filter((c) => !c.ack_overdue && c.days_left != null && c.days_left >= 0 && c.days_left <= 3).length;
  const complaints = v.open.filter((c) => c.kind === "complaint").length;
  const of = complaints ? ` ${complaints} of the open cases ${complaints === 1 ? "is a complaint" : "are complaints"}.` : "";
  if (late) return { tone: "danger", text: `${late} case${late === 1 ? " has" : "s have"} missed a deadline.${of}` };
  if (soon) return { tone: "warn", text: `${soon} case${soon === 1 ? " is" : "s are"} due within 3 days.${of}` };
  if (v.open.length) return { tone: "ok", text: `${v.open.length} open, none close to a deadline.${of}` };
  return { tone: "ok", text: "No open cases." };
}

export default function CasesPage() {
  const [view, setView] = useState<View | null>(null);
  const [error, setError] = useState("");
  useEffect(() => { load().then(setView).catch((e) => setError((e as Error).message)); }, []);
  if (!view) return <Pending id="cases" error={error} />;
  return <CasesView view={view} onChange={setView} />;
}

const label = (m: Record<string, string>) => (v: string) => m[v] ?? v;

export function CasesView({ view, onChange, initiallyOpen = null, tab: asked }: { view: View; onChange: (v: View) => void; initiallyOpen?: string | null; tab?: string }) {
  const here = useTab("cases");
  const tab = asked ?? here;
  const [adding, setAdding] = useState(false);
  const [openId, setOpenId] = useState<string | null>(initiallyOpen);
  const top = summary(view);
  const answered = tab === "answered";
  const list = answered ? view.closed : view.open;
  return (
    <Page id="cases" tab={tab} counts={{ new: fresh(view).length, open: view.open.length }}
      actions={view.can_manage && !adding && <button type="button" className="primary" onClick={() => setAdding(true)}>Open a case</button>}>
      {adding && <OpenForm now={view.now} onCancel={() => setAdding(false)}
        onSave={async (n) => { const v = await openCase(n); onChange(v); setAdding(false); setOpenId(v.open.find((c) => c.subject === n.subject.trim())?.id ?? null); }} />}
      {tab === "new" ? <FromApp view={view} onChange={onChange} onTaken={(id) => { setOpenId(id); window.location.hash = "#cases/open"; }} /> : tab === "register" ? <RegisterTab reg={view.complaints_12m} /> : tab === "targets" ? <TargetsTab view={view} onChange={onChange} /> : <>
        {!answered && view.open.length > 0 && <p className={`status ${top.tone}`} role={top.tone === "danger" ? "alert" : "status"}><strong>{top.text}</strong></p>}
        <List key={tab} id={`cases-${tab}`} label={answered ? "Answered cases" : "Open cases"} items={list} rowKey={(c) => c.id} open={openId}
          empty={answered ? "No case has been answered yet." : "No open cases. Log each one the day it arrives, so the deadline starts from the right date."}
          search={(c) => [c.ref, c.subject, c.detail, c.requester, c.contact, c.owner].join(" ")} searchHint="Search by subject, person or reference"
          filters={[
            { key: "kind", label: "Kind", options: optionsFrom(list, (c) => c.kind, label(KIND)), test: (c, v) => c.kind === v },
            { key: "about", label: "About", options: optionsFrom(list, (c) => c.category, label(CATEGORY)), test: (c, v) => c.category === v },
            { key: "owner", label: "Owner", options: optionsFrom(list, (c) => c.owner), test: (c, v) => c.owner === v },
          ]}
          tone={(c) => (deadline(c).pill === "danger" ? "danger" : undefined)}
          columns={[
            { key: "subject", label: "Case", sort: (c) => c.subject, cell: (c) => <><strong>{c.subject}</strong><span className="sub">{c.ref}, {CATEGORY[c.category]}</span></> },
            { key: "who", label: "From", sort: (c) => c.requester, cell: (c) => <>{c.requester}<span className="sub">{CHANNEL[c.channel]}, {when(c.received_at)}</span></> },
            { key: "kind", label: "Kind", sort: (c) => c.kind, cell: (c) => <span className="pills"><span className={`pill ${c.kind === "complaint" ? "warn" : ""}`}>{KIND[c.kind]}</span>{c.upheld && <span className="pill">{UPHELD[c.upheld]}</span>}</span> },
            { key: "due", label: "Deadline", sort: (c) => c.resolve_due_on, cell: (c) => { const due = deadline(c); return <span className={`pill ${due.pill}`}>{due.text}</span>; } },
            { key: "owner", label: "Owner", sort: (c) => c.owner, cell: (c) => c.owner ?? "Nobody" },
          ]}
          expand={(c) => <CaseBody c={c} view={view} onChange={onChange} />} />
      </>}
    </Page>
  );
}

const ASKED: Record<string, string> = { document: "Wrong document sent", problem: "Problem", question: "Question", complaint: "Complaint" };

type Taking = { view: View; onChange: (v: View) => void; onTaken: (caseId: string) => void };

function FromApp({ view, onChange, onTaken }: Taking) {
  if (view.from_app === null) return <p className="status warn" role="alert"><strong>The borrower app did not answer, so new requests can't be shown. The cases already open are on the next tab. Try again shortly.</strong></p>;
  const list = fresh(view);
  return (
    <List id="cases-new" label="Requests from the app" items={list} rowKey={(r) => r.id} empty="No new requests. Clients write from Help in the app."
      search={(r) => [r.ref, r.name, r.contact, ...r.messages.map((m) => m.body)].join(" ")} searchHint="Search by person, reference or words"
      columns={[
        { key: "what", label: "Request", sort: (r) => r.kind, cell: (r) => <><strong>{ASKED[r.kind] ?? r.kind}</strong><span className="sub">{r.ref}{r.document ? `, ${r.document.file_name}` : ""}</span></> },
        { key: "who", label: "From", sort: (r) => r.name, cell: (r) => r.name },
        { key: "when", label: "Sent", sort: (r) => r.created_at, cell: (r) => when(r.created_at) },
      ]}
      expand={(r) => <NewRequest r={r} view={view} onChange={onChange} onTaken={onTaken} />} />
  );
}

function NewRequest({ r, view, onChange, onTaken }: Taking & { r: HelpRequest }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  return (
    <div className="stack">
      <Conversation r={r} />
      <Facts rows={[["Contact", r.contact], ["Borrower", <a href={`#clients/${r.client_id}`}>Open the borrower</a>]]} />
      {err && <p className="err" role="alert">{err}</p>}
      {view.can_manage && <>
        <p className="hint">Taking it opens a case in your name and tells the client that someone is looking at it, and by when we answer.</p>
        <div className="actions left"><button type="button" className="primary" disabled={busy} onClick={async () => {
          setBusy(true); setErr("");
          try { const v = await take(r); const c = v.open.find((x) => x.app_request_id === r.id); onChange(v); if (c) onTaken(c.id); }
          catch (e) { setErr((e as Error).message); setBusy(false); }
        }}>{busy ? "Taking…" : "Take this one"}</button></div>
      </>}
    </div>
  );
}

/** What the client wrote and was told, as the app has it. */
function Conversation({ r }: { r: HelpRequest }) {
  const d = r.document;
  return (
    <>
      {d && <p>About <strong>{d.file_name}</strong> <span className="muted">({DOC_TYPE[d.doc_type as keyof typeof DOC_TYPE] ?? d.doc_type}{d.doc_date ? `, ${day(d.doc_date)}` : ""}{d.unlocked_until ? `, unlocked until ${when(d.unlocked_until)}` : ", locked"})</span></p>}
      <ol className="timeline" aria-label="What the client wrote and was told">
        {r.messages.map((m, n) => <li key={n}><time>{when(m.at)}</time> <span className="muted">{m.from_client ? r.name : "Ficium"}</span><br /><span style={{ whiteSpace: "pre-wrap" }}>{m.body}</span></li>)}
      </ol>
    </>
  );
}

function RegisterTab({ reg }: { reg: View["complaints_12m"] }) {
  if (reg.received === 0) return <p className="empty-box">No complaints in the last 12 months.</p>;
  const by = Object.entries(reg.by_category) as [Category, number][];
  return (
    <>
      <p className="muted">Complaints received in the last 12 months.</p>
      <dl className="stat-row">
        <div><dt>Received</dt><dd><strong>{reg.received}</strong><span className="muted">{reg.received - reg.resolved} still open</span></dd></div>
        <div><dt>Answered on time</dt><dd><strong>{pct(reg.on_time, reg.resolved)}</strong><span className="muted">{reg.on_time} of {reg.resolved} answered</span></dd></div>
        <div><dt>Upheld</dt><dd><strong>{pct(reg.upheld + reg.partly, reg.resolved)}</strong><span className="muted">{reg.upheld} fully, {reg.partly} partly, {reg.not_upheld} not</span></dd></div>
        <div><dt>Taken further</dt><dd><strong>{reg.referred}</strong><span className="muted">referred to a regulator or ombudsman</span></dd></div>
      </dl>
      <List id="complaints-by" label="Complaints by subject" items={by} rowKey={([k]) => k} empty="None." initialSort={{ key: "n", dir: "desc" }}
        columns={[{ key: "about", label: "About", sort: ([k]) => CATEGORY[k] ?? k, cell: ([k]) => CATEGORY[k] ?? k }, { key: "n", label: "Complaints", num: true, sort: ([, n]) => n, cell: ([, n]) => n }]} />
    </>
  );
}

function TargetsTab({ view, onChange }: { view: View; onChange: (v: View) => void }) {
  return (
    <>
      <p className="muted" style={{ marginBottom: 16 }}>Ficium's own targets, copied onto each case when it is opened: changing one never moves an existing deadline. If Ficium is licensed, set them to the regulator's complaint rules.</p>
      <List id="case-targets" label="Targets" items={view.targets} rowKey={(t) => t.kind} empty="No targets set."
        columns={[
          { key: "kind", label: "Kind", sort: (t) => KIND[t.kind], cell: (t) => <strong>{KIND[t.kind]}</strong> },
          { key: "ack", label: "Acknowledge within", sort: (t) => t.ack_hours, cell: (t) => `${t.ack_hours} hours` },
          { key: "answer", label: "Answer within", sort: (t) => t.resolve_days, cell: (t) => `${t.resolve_days} days` },
        ]}
        expand={view.can_manage ? (t, close) => <TargetForm t={t} onCancel={close} onSave={async (a, d, r) => { onChange(await saveTarget(t, a, d, r)); close(); }} /> : undefined} />
    </>
  );
}

function CaseBody({ c, view, onChange }: { c: Case; view: View; onChange: (v: View) => void }) {
  const asked = c.app_request_id ? view.from_app?.find((r) => r.id === c.app_request_id) : undefined;
  return (
    <div className="stack">
      {asked?.status === "withdrawn" && !c.resolved_at && <p className="status warn" role="status"><strong>The client withdrew this in the app. Mark it withdrawn.</strong></p>}
      {asked && asked.messages.at(-1)?.from_client && asked.messages.length > 1 && !c.resolved_at && asked.status !== "withdrawn" && <p className="status warn" role="status"><strong>The client has replied.</strong></p>}
      {asked ? <Conversation r={asked} /> : <p>{c.detail}</p>}
      {c.app_request_id && view.from_app === null && <p className="hint">The borrower app did not answer: only the first message shows.</p>}
      <DocumentRequests list={c.documents} />
      <Facts rows={[["Contact", c.contact], ["Borrower", c.client_id ? <a href={`#clients/${c.client_id}`}>Open the borrower</a> : null],
        ["Acknowledge by", `${when(c.ack_due_at)}${c.acknowledged_at ? ` (done ${when(c.acknowledged_at)})` : ""}`], ["Answer by", day(c.resolve_due_on)],
        ["Answer", c.outcome], ["Put right", c.redress], ["Referred to", c.referred_to ? `${c.referred_to}, ${when(c.referred_at)}` : null]]} />
      <ol className="timeline" aria-label={c.app_request_id ? "What was done here (the client does not see this list)" : "What was done"}>
        {c.events.map((e, n) => <li key={n}><time>{when(e.at)}</time> <span className="muted">{e.by}</span><br />{e.text}</li>)}
      </ol>
      {view.can_manage && <Actions c={c} view={view} onChange={onChange} />}
    </div>
  );
}

type Form = { label: string; text: string; min: number; /** Case from the app: the client reads it. */ told?: string; decide?: boolean; at?: boolean; grave?: boolean; submit: string };
const FORMS: Partial<Record<Action, Form>> = {
  note: { label: "Add a note", text: "Note", min: 1, submit: "Add note" },
  acknowledge: { label: "Acknowledge", text: "How it was acknowledged, and what the person was told", min: 5, submit: "Acknowledge" },
  resolve: { label: "Answer", text: "The answer given", told: "The answer. The client reads this in the app, word for word", min: 10, decide: true, submit: "Record the answer" },
  withdraw: { label: "Withdrawn", text: "How the person withdrew it", min: 10, submit: "Mark withdrawn" },
  reopen: { label: "Reopen", text: "Why it is reopened", min: 10, submit: "Reopen" },
  referred: { label: "Referred onwards", text: "To whom (a regulator, an ombudsman, a court)", min: 3, at: true, submit: "Record the referral" },
};

function Actions({ c, view, onChange }: { c: Case; view: View; onChange: (v: View) => void }) {
  const [action, setAction] = useState<Action | null>(null);
  const [text, setText] = useState("");
  const [upheld, setUpheld] = useState<Upheld | "">("");
  const [redress, setRedress] = useState("");
  const [at, setAt] = useState(localNow(view.now));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const closed = c.resolved_at !== null;
  const complaint = c.kind === "complaint";
  const inApp = c.app_request_id !== null;
  const [writing, setWriting] = useState(false);
  const [needsClient, setNeedsClient] = useState(false);
  const [fixing, setFixing] = useState(false);
  const send = async () => {
    setBusy(true); setErr("");
    try { onChange(await reply(c, text.trim(), needsClient)); setWriting(false); setText(""); setNeedsClient(false); }
    catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  if (fixing) return <DocumentForm c={c} view={view} onChange={onChange} onCancel={() => setFixing(false)} />;
  const canDecide = !complaint || view.can_resolve_complaint;
  const run = async (a: Action, input: Record<string, string> = {}) => {
    setBusy(true); setErr("");
    try { onChange(await act(c, a, input)); setAction(null); setText(""); }
    catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  const choose = (a: Action) => { setErr(""); setText(""); if (FORMS[a]) setAction(a); else void run(a); };
  const f = action ? FORMS[action]! : null;
  const ready = f && text.trim().length >= f.min && (!f.decide || !complaint || (upheld && (upheld === "not_upheld" || redress.trim())));
  const btn = (a: Action, label: string, show = true) => show && <button key={a} type="button" className="ghost" disabled={busy} onClick={() => choose(a)}>{label}</button>;
  return (
    <div className="stack">
      {!f && !writing && <div className="actions left">
        {inApp && !closed && <button type="button" className="primary" disabled={busy} onClick={() => { setErr(""); setText(""); setWriting(true); }}>Write to the client…</button>}
        {!closed && c.client_id && view.can_request_document && <button type="button" className="ghost" disabled={busy} onClick={() => setFixing(true)}>Unlock or correct a document…</button>}
        {btn("acknowledge", "Acknowledge…", !closed && !c.acknowledged_at)}
        {btn("resolve", "Record the answer…", !closed && canDecide)}
        {btn("note", inApp ? "Add a note (staff only)" : "Add a note")}
        {btn("take", "Take it over", !closed && !c.mine)}
        {btn("withdraw", "Withdrawn…", !closed)}
        {btn("reopen", "Reopen…", closed)}
        {btn("referred", "Referred onwards…", complaint && !c.referred_to)}
      </div>}
      {!f && !closed && complaint && !view.can_resolve_complaint && <p className="hint">Only compliance can decide a complaint.</p>}
      {writing && (
        <div className="confirm">
          <label htmlFor={`cw-${c.id}`}>Message to the client. They read it in the app, word for word</label>
          <textarea id={`cw-${c.id}`} rows={4} maxLength={4000} value={text} onChange={(e) => setText(e.target.value)} />
          <label className="check"><input type="checkbox" checked={needsClient} onChange={(e) => setNeedsClient(e.target.checked)} /> We need an answer from them</label>
          <div className="actions">
            <button type="button" className="ghost" disabled={busy} onClick={() => setWriting(false)}>Cancel</button>
            <button type="button" className="primary" disabled={busy || text.trim().length < 5} onClick={send}>{busy ? "Sending…" : "Send"}</button>
          </div>
        </div>
      )}
      {f && action && (
        <div className={`confirm ${f.grave ? "grave" : ""}`}>
          <p className="consequence">{f.label}</p>
          <label htmlFor={`ct-${c.id}`}>{inApp && f.told ? f.told : f.text}</label>
          <textarea id={`ct-${c.id}`} rows={3} maxLength={4000} value={text} onChange={(e) => setText(e.target.value)} />
          {f.decide && complaint && <div className="two">
            <div className="fld"><label htmlFor={`up-${c.id}`}>Decision</label>
              <select id={`up-${c.id}`} value={upheld} onChange={(e) => setUpheld(e.target.value as Upheld | "")}>
                <option value="">Choose…</option>{(Object.keys(UPHELD) as Upheld[]).map((u) => <option key={u} value={u}>{UPHELD[u]}</option>)}
              </select></div>
            <div className="fld"><label htmlFor={`rd-${c.id}`}>What was put right</label>
              <input id={`rd-${c.id}`} maxLength={1000} value={redress} onChange={(e) => setRedress(e.target.value)} aria-describedby={`rd-h-${c.id}`} />
              <p className="hint" id={`rd-h-${c.id}`}>Required when upheld. An apology counts: say so.</p></div>
          </div>}
          {f.at && <div className="fld"><label htmlFor={`at-${c.id}`}>When (Mauritius time)</label>
            <input id={`at-${c.id}`} type="datetime-local" value={at} onChange={(e) => setAt(e.target.value)} /></div>}
          <div className="actions">
            <button type="button" className="ghost" disabled={busy} onClick={() => setAction(null)}>Cancel</button>
            <button type="button" className="primary" disabled={busy || !ready} onClick={() => run(action, {
              text, ...(f.decide && complaint ? { upheld, redress } : {}), ...(f.at ? { at: fromLocal(at) } : {}) })}>{busy ? "Saving…" : f.submit}</button>
          </div>
        </div>
      )}
      {err && <p className="err" role="alert">{err}</p>}
    </div>
  );
}

const blank = (now: string): NewCase => ({ kind: "", category: "", subject: "", detail: "", requester: "", contact: "", client_id: "", channel: "", received_at: localNow(now) });

function OpenForm({ now, onCancel, onSave }: { now: string; onCancel: () => void; onSave: (n: NewCase) => Promise<void> }) {
  const [n, setN] = useState<NewCase>(blank(now));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const set = (k: keyof NewCase) => (e: { target: { value: string } }) => setN({ ...n, [k]: e.target.value });
  const ready = n.kind && n.category && n.channel && n.subject.trim().length >= 5 && n.detail.trim().length >= 10 && n.requester.trim() && n.contact.trim() && n.received_at;
  return (
    <section className="panel form" aria-labelledby="case-new">
      <h2 id="case-new">Open a case</h2>
      <div className="two">
        <div className="fld"><label htmlFor="cs-kind">Kind</label>
          <select id="cs-kind" value={n.kind} onChange={set("kind")}><option value="">Choose…</option>
            {(Object.keys(KIND) as Kind[]).map((k) => <option key={k} value={k}>{KIND[k]}</option>)}</select></div>
        <div className="fld"><label htmlFor="cs-cat">About</label>
          <select id="cs-cat" value={n.category} onChange={set("category")}><option value="">Choose…</option>
            {(Object.keys(CATEGORY) as Category[]).map((k) => <option key={k} value={k}>{CATEGORY[k]}</option>)}</select></div>
        <div className="fld"><label htmlFor="cs-ch">Arrived by</label>
          <select id="cs-ch" value={n.channel} onChange={set("channel")}><option value="">Choose…</option>
            {(Object.keys(CHANNEL) as Channel[]).map((k) => <option key={k} value={k}>{CHANNEL[k]}</option>)}</select></div>
        <div className="fld"><label htmlFor="cs-at">Received (Mauritius time)</label>
          <input id="cs-at" type="datetime-local" value={n.received_at} onChange={set("received_at")} /></div>
      </div>
      <div className="fld"><label htmlFor="cs-sub">Subject</label><input id="cs-sub" maxLength={120} value={n.subject} onChange={set("subject")} /></div>
      <div className="fld"><label htmlFor="cs-det">What they said</label><textarea id="cs-det" rows={3} maxLength={4000} value={n.detail} onChange={set("detail")} /></div>
      <div className="two">
        <div className="fld"><label htmlFor="cs-name">Name</label><input id="cs-name" maxLength={120} value={n.requester} onChange={set("requester")} /></div>
        <div className="fld"><label htmlFor="cs-contact">Email or phone</label><input id="cs-contact" maxLength={200} value={n.contact} onChange={set("contact")} /></div>
        <div className="fld"><label htmlFor="cs-client">Borrower id, if a borrower</label><input id="cs-client" maxLength={36} value={n.client_id} onChange={set("client_id")} /></div>
      </div>
      {err && <p className="err" role="alert">{err}</p>}
      <div className="actions">
        <button type="button" className="ghost" disabled={busy} onClick={onCancel}>Cancel</button>
        <button type="button" className="primary" disabled={busy || !ready} onClick={async () => {
          setBusy(true); setErr("");
          try { await onSave({ ...n, received_at: fromLocal(n.received_at) }); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
        }}>{busy ? "Opening…" : "Open case"}</button>
      </div>
    </section>
  );
}

function TargetForm({ t, onCancel, onSave }: { t: Target; onCancel: () => void; onSave: (ack: number, days: number, reason: string) => Promise<void> }) {
  const [ack, setAck] = useState(String(t.ack_hours));
  const [days, setDays] = useState(String(t.resolve_days));
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  return (
    <div className="form">
      <div className="two">
        <div className="fld"><label htmlFor={`ta-${t.kind}`}>Acknowledge within (hours)</label>
          <input id={`ta-${t.kind}`} type="number" inputMode="numeric" min={1} max={720} value={ack} onChange={(e) => setAck(e.target.value)} /></div>
        <div className="fld"><label htmlFor={`td-${t.kind}`}>Answer within (days)</label>
          <input id={`td-${t.kind}`} type="number" inputMode="numeric" min={1} max={365} value={days} onChange={(e) => setDays(e.target.value)} /></div>
      </div>
      <div className="fld"><label htmlFor={`tr-${t.kind}`}>Reason for this change</label>
        <textarea id={`tr-${t.kind}`} rows={2} maxLength={2000} value={reason} onChange={(e) => setReason(e.target.value)} /></div>
      {err && <p className="err" role="alert">{err}</p>}
      <div className="actions">
        <button type="button" className="ghost" disabled={busy} onClick={onCancel}>Cancel</button>
        <button type="button" className="primary" disabled={busy || reason.trim().length < 10} onClick={async () => {
          setBusy(true); setErr("");
          try { await onSave(Number(ack), Number(days), reason.trim()); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
        }}>{busy ? "Saving…" : "Save targets"}</button>
      </div>
    </div>
  );
}
