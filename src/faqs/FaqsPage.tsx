import { useState, type FormEvent } from "react";
import { MIN_REASON } from "../../api/_lib/checks";
import { FAQ_LIMITS } from "../../api/_lib/faq-limits";
import type { Use } from "../../api/_lib/faqs";
import ChangeTable from "../shared/ChangeTable";
import { when } from "../shared/Decide";
import History from "../shared/History";
import { useLoad } from "../shared/useLoad";
import List, { optionsFrom } from "../ui/List";
import Page, { Pending, WaitingNote, useTab } from "../ui/Page";
import { go, useParts } from "../ui/route";
import { NAMES, ask, differs, hide, load, loadUse, order, remove, save, type Faq, type State } from "./api";

const BACK = { href: "#faqs", label: "Common questions" };
/** The country the borrower app is open in. */
const COUNTRY = "MU";
const DONE: Record<string, string> = { "faq.saved": "text saved", "faq.asked": "asked for approval", "faq.approved": "approved", "faq.rejected": "rejected",
  "faq.withdrawn": "withdrawn", "faq.hidden": "hidden", "faq.deleted": "deleted", "faq.ordered": "order changed" };

export const statusOf = (f: Faq): { label: string; tone: string } =>
  f.waiting_by ? { label: "Waiting for approval", tone: "warn" }
    : !f.shown ? { label: "Not shown", tone: "muted" }
    : differs(f) ? { label: "Shown, new draft", tone: "warn" } : { label: "Shown", tone: "ok" };

/** App > Common questions: the list, each with its answer, and one page to write one. */
export default function FaqsPage() {
  const tab = useTab("faqs"), parts = useParts();
  const { data: state, setData, error, reload } = useLoad(load);
  const { data: use, error: noUse } = useLoad(loadUse);
  if (!state) return <Pending id="faqs" error={error} retry={reload} />;
  const editing = parts[1] === "edit" ? state.faqs.find((f) => f.id === parts[2]) : undefined;
  if (editing || parts[1] === "new") return <Editor key={editing ? `${editing.id}:${editing.version}` : "new"} faq={editing} topics={[...new Set(state.faqs.map((f) => f.topic))]} onSaved={(s) => { setData(s); go("faqs"); }} />;
  return <FaqsView state={state} use={use} noUse={!!noUse} tab={tab} onChange={setData} />;
}

export function FaqsView({ state, use, noUse, tab, onChange }: { state: State; use: Use | null; noUse: boolean; tab: string; onChange: (s: State) => void }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const run = async (fn: () => Promise<State>) => {
    setBusy(true); setErr("");
    try { onChange(await fn()); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  const drafts = state.faqs.filter((f) => !f.waiting_by && differs(f));
  const uses = (f: Faq) => use?.[f.id] ?? { opened: 0, asked: 0 };

  return (
    <Page id="faqs" tab={tab} actions={state.can.change && tab === "list" && <>
        {drafts.length > 0 && <button type="button" className="ghost" disabled={busy} onClick={() => run(() => ask(drafts.map((f) => f.id)))}>Ask to show {drafts.length === 1 ? "1 draft" : `all ${drafts.length} drafts`}</button>}
        <a className="primary" href="#faqs/new">New question</a></>}>
      {err && <p className="err" role="alert">{err}</p>}
      {tab === "list" ? <div className="stack">
        {state.faqs.some((f) => f.waiting_by) && <WaitingNote>Clients see a new text once a second admin approves it.</WaitingNote>}
        {noUse && <p className="hint" role="note">How often each question is opened can't be shown right now.</p>}
        <List id="faqs" label="Common questions" items={state.faqs} rowKey={(f) => f.id} empty="No questions yet. Write the first one."
          search={(f) => `${f.topic} ${f.question} ${f.answer}`} searchHint="Search questions and answers"
          filters={[
            { key: "topic", label: "Topic", options: optionsFrom(state.faqs, (f) => f.topic), test: (f, v) => f.topic === v },
            { key: "status", label: "Status", options: optionsFrom(state.faqs, (f) => statusOf(f).label), test: (f, v) => statusOf(f).label === v },
          ]}
          columns={[
            { key: "question", label: "Question", sort: (f) => f.question, cell: (f) => <><strong>{f.question}</strong><span className="sub">{f.topic}</span></> },
            { key: "status", label: "Status", sort: (f) => statusOf(f).label, cell: (f) => <span className={`pill ${statusOf(f).tone}`}>{statusOf(f).label}</span> },
            ...(use ? [
              { key: "opened", label: "Opened, 30 days", num: true, sort: (f: Faq) => uses(f).opened, cell: (f: Faq) => uses(f).opened },
              { key: "asked", label: "Then asked Fixie", num: true, sort: (f: Faq) => uses(f).asked, cell: (f: Faq) => uses(f).asked },
            ] : []),
          ]}
          expand={(f) => <Detail f={f} state={state} busy={busy} run={run} />} />
      </div> : <History id="faqs-history" items={state.history.map((h) => ({ id: String(h.id), title: h.question ?? "All questions", outcome: DONE[h.action] ?? h.action, by: h.actor, when: h.at, reason: h.reason,
          body: h.answer ? <p className="prewrap">{h.answer}</p> : undefined }))} />}
    </Page>
  );
}

function Detail({ f, state, busy, run }: { f: Faq; state: State; busy: boolean; run: (fn: () => Promise<State>) => Promise<void> }) {
  const [hiding, setHiding] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [reason, setReason] = useState("");
  const ids = state.faqs.filter((x) => x.country === f.country).map((x) => x.id), at = ids.indexOf(f.id);
  const move = (by: -1 | 1) => { const x = [...ids]; [x[at], x[at + by]] = [x[at + by]!, x[at]!]; return run(() => order(f.country, x)); };

  return (
    <div className="stack">
      {f.shown && differs(f)
        ? <ChangeTable r={{ change: { rows: (["topic", "question", "answer"] as const).map((k) => ({ field: NAMES[k], before: f.shown![k], after: f[k] })) } }} hint={null} />
        : <p className="prewrap">{f.answer}</p>}
      <p className="hint">{f.updated_by ? `Written by ${f.updated_by}, ${when(f.updated_at)}.` : "First draft, not yet read by anyone."}</p>
      {f.note && <p className="status warn"><strong>Rejected:</strong> {f.note}</p>}
      {f.waiting_by && <WaitingNote id={f.id}>{f.mine ? "You" : f.waiting_by} asked to show this text to clients.</WaitingNote>}
      {state.can.change && (hiding ? <div className="confirm" role="group" aria-label={`Hide ${f.question}`}>
          <label htmlFor={`why-${f.id}`}>Why hide it? Clients stop seeing it at once.</label>
          <textarea id={`why-${f.id}`} rows={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
          <div className="actions">
            <button type="button" className="ghost" onClick={() => setHiding(false)}>Cancel</button>
            <button type="button" className="primary destructive" disabled={busy || reason.trim().length < MIN_REASON} onClick={() => run(() => hide(f, reason.trim()))}>Hide it</button>
          </div>
        </div>
        : <div className="actions left">
          <a className="primary" href={`#faqs/edit/${f.id}`}>Edit</a>
          {!f.waiting_by && differs(f) && <button type="button" className="ghost" disabled={busy} onClick={() => run(() => ask([f.id]))}>Ask to show it</button>}
          <button type="button" className="ghost" disabled={busy || at === 0} onClick={() => move(-1)}>Move up</button>
          <button type="button" className="ghost" disabled={busy || at === ids.length - 1} onClick={() => move(1)}>Move down</button>
          {f.shown ? <button type="button" className="ghost destructive-ghost" onClick={() => setHiding(true)}>Hide</button>
            : <button type="button" className="ghost destructive-ghost" disabled={busy} onClick={() => (deleting ? run(() => remove(f)) : setDeleting(true))}>{deleting ? "Delete for good?" : "Delete"}</button>}
        </div>)}
    </div>
  );
}

function Editor({ faq, topics, onSaved }: { faq?: Faq; topics: string[]; onSaved: (s: State) => void }) {
  const [t, setT] = useState({ topic: faq?.topic ?? "", question: faq?.question ?? "", answer: faq?.answer ?? "" });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true); setErr("");
    try { onSaved(await save({ ...t, country: faq?.country ?? COUNTRY }, faq)); } catch (x) { setErr((x as Error).message); setBusy(false); }
  };
  const field = (k: keyof typeof FAQ_LIMITS) => ({ id: `faq-${k}`, required: true, minLength: FAQ_LIMITS[k][0], maxLength: FAQ_LIMITS[k][1], value: t[k],
    onChange: (e: { target: { value: string } }) => setT({ ...t, [k]: e.target.value }) });

  return (
    <Page id="faqs" back={BACK} title={faq ? "Edit a question" : "New question"} about={faq?.shown ? "Clients keep reading the approved text until a second admin approves this one." : "Clients see it once a second admin approves it."}>
      <form className="panel form" onSubmit={submit}>
        {faq?.waiting_by && <p className="status warn">This text is waiting for approval. Saving a new one takes the request back.</p>}
        <div className="fld"><label htmlFor="faq-topic">Topic</label><input {...field("topic")} list="faq-topics" /><datalist id="faq-topics">{topics.map((x) => <option key={x} value={x} />)}</datalist></div>
        <div className="fld"><label htmlFor="faq-question">Question</label><input {...field("question")} /></div>
        <div className="fld"><label htmlFor="faq-answer">Answer</label><textarea {...field("answer")} rows={12} />
          <span className="hint">{t.answer.length}/{FAQ_LIMITS.answer[1]}. Use **bold**, “- ” for a list and “1. ” for steps. Leave out rates and rules that change: nobody is told when an answer goes out of date.</span></div>
        {err && <p className="err" role="alert">{err}</p>}
        <div className="actions"><a className="ghost" href="#faqs">Cancel</a><button type="submit" className="primary" disabled={busy}>{busy ? "Saving…" : "Save draft"}</button></div>
      </form>
    </Page>
  );
}
