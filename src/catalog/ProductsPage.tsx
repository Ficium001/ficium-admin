import { useState } from "react";
import { MIN_REASON } from "../../api/_lib/checks";
import History, { type Entry } from "../shared/History";
import { useLoad } from "../shared/useLoad";
import List, { optionsFrom } from "../ui/List";
import Page, { Facts, Pending, WaitingNote, useTab } from "../ui/Page";
import { go, useParts } from "../ui/route";
import { load, reorder, type ProductRow, type State } from "./api";
import { inCountry, splitCountry } from "./address";
import { describe, money, currencies } from "./describe";
import { ProductEditor, typeName } from "./ProductEditor";
import { QuizEditor } from "./QuizEditor";

const ACTIONS: Record<string, string> = {
  "catalog.product_saved": "saved", "catalog.product_deleted": "deleted", "catalog.reordered": "reordered the products",
  "catalog.quiz_saved": "changed the quiz", "catalog.change_requested": "asked for approval",
  "catalog.change_approved": "approved", "catalog.change_rejected": "rejected", "catalog.change_withdrawn": "withdrew",
  "catalog.change_expired": "expired",
};

/**
 * Marketplace > Products: every product a borrower can ask for, its limits and
 * questions, and the "Not sure what fits?" quiz. Changes reach the app within a
 * minute. Switching a product on, or widening its limits, needs a second admin.
 */
export default function ProductsPage() {
  const tab = useTab("products");
  // The country is the last part of the address ("#products/edit/leasing/KE"), so a reload or a bookmark never edits another's.
  const { country, parts } = splitCountry(useParts());
  const { data: state, setData, error, reload } = useLoad(() => load(country), [country]);
  const [ordering, setOrdering] = useState<string[] | null>(null);
  if (!state || state.country !== country) return <Pending id="products" error={error} retry={reload} />;
  const at = (path: string) => inCountry(path, country), mur = (n: number) => money(n, state.currency);
  const here = state.countries.find((c) => c.country === country), abroad = country === "MU" ? "" : `, ${here?.name ?? country}`;
  const row = (code: string) => state.products.find((p) => p.code === code);

  // "#products/edit/<code>", "#products/new", "#products/quiz/edit": each form is a page of its own.
  const editing = parts[1] === "edit" ? row(parts[2] ?? "") : undefined;
  const save = (to: string) => (s: State) => { setData(s); go(at(to)); };
  if (editing || parts[1] === "new") return (
    <Page id="products" back={{ href: `#${at("products/list")}`, label: `Products${abroad}` }} title={`${editing ? editing.doc.label : "New product"}${abroad}`} about={editing ? "Its limits, and the questions it asks." : "It stays off until a second admin switches it on."}>
      <ProductEditor key={editing?.code ?? "new"} row={editing ?? null} state={state} onSaved={save("products/list")} onCancel={() => go(at("products/list"))} />
    </Page>
  );
  if (parts[1] === "quiz" && parts[2] === "edit") return (
    <Page id="products" back={{ href: `#${at("products/quiz")}`, label: "Quiz" }} title={`Edit the quiz${abroad}`}><QuizEditor state={state} onSaved={save("products/quiz")} onCancel={() => go(at("products/quiz"))} /></Page>
  );

  const waiting = (code: string) => state.requests.find((r) => r.status === "pending" && r.code === code);
  return (
    <Page id="products" tab={tab} within={country === "MU" ? undefined : country} actions={state.can.change && (tab === "list" ? !ordering && <>
        <button className="ghost" onClick={() => setOrdering(state.products.map((p) => p.code))}>Change order</button><a className="primary" href={`#${at("products/new")}`}>New product</a></>
      : tab === "quiz" && <a className="primary" href={`#${at("products/quiz/edit")}`}>Edit the quiz</a>)}>
      {state.countries.length > 1 && <div className="fld" style={{ maxWidth: 360, marginBottom: 16 }}><label htmlFor="p-country">Country</label>
        <select id="p-country" value={country} onChange={(e) => { setOrdering(null); go(inCountry(`products/${tab}`, e.target.value)); }}>
          {state.countries.map((c) => <option key={c.country} value={c.country}>{c.name} ({c.currency}){c.status === "live" ? "" : c.status === "paused" ? ", paused" : ", not open yet"}</option>)}
        </select></div>}
      {here?.status === "draft" && tab === "list" && <p className="status" role="note" style={{ marginBottom: 16 }}>These started as a copy of another country's products, all off. For each one, check the limits, the
        questions and any local name in them, write its info page from {here.name}'s own rules, then switch it on. {here.name} itself opens from <a href="#markets">Countries</a>.</p>}
      {tab === "list" && (ordering
        ? <Reorder codes={ordering} rows={state.products} country={country} onChange={setOrdering} onDone={(s) => { setOrdering(null); if (s) setData(s); }} />
        : <List key={country} id="products" label="Products" items={state.products} rowKey={(r) => r.code} empty="No products yet."
            search={(r) => [r.doc.label, r.code, r.doc.hint, typeName(r.doc.productType), ...r.doc.aliases].join(" ")} searchHint="Search products"
            filters={[
              { key: "state", label: "State", options: [{ value: "on", label: "Offered" }, { value: "off", label: "Off" }], test: (r, v) => r.doc.active === (v === "on") },
              { key: "type", label: "Type", options: optionsFrom(state.products, (r) => r.doc.productType, typeName), test: (r, v) => r.doc.productType === v },
            ]}
            columns={[
              { key: "label", label: "Product", sort: (r) => r.doc.label, cell: (r) => <><strong>{r.doc.label}</strong><span className="sub">{typeName(r.doc.productType)}</span></> },
              { key: "state", label: "State", sort: (r) => (r.doc.active ? 1 : 0), cell: (r) => <span className="pills"><span className={`pill ${r.doc.active ? "ok" : ""}`}>{r.doc.active ? "Offered" : "Off"}</span>{waiting(r.code) && <span className="pill warn">Change waiting</span>}</span> },
              { key: "amount", label: "Amount", sort: (r) => r.doc.maxAmount, cell: (r) => `${mur(r.doc.minAmount)} to ${mur(r.doc.maxAmount)}` },
              { key: "term", label: "Term", sort: (r) => r.doc.maxTerm, cell: (r) => `${r.doc.minTerm} to ${r.doc.maxTerm} months` },
              { key: "questions", label: "Questions", num: true, sort: (r) => r.doc.questions.length, cell: (r) => r.doc.questions.length },
            ]}
            expand={(r) => { const w = waiting(r.code); return <div className="stack">
              <Facts rows={[["Description", r.doc.hint], ["Currencies", currencies(r.doc, state.currency)], ["Info page", r.doc.info ? `Last checked on ${r.doc.info.checkedOn}${r.doc.info.source ? `, source ${r.doc.info.source}` : ""}` : "Not written"],
                ["On Home", r.doc.home ? "Yes" : "No"], ["Code", <code>{r.code}</code>], ["Link words", r.doc.aliases.join(", ")]]} />
              <ol className="bullets">{r.doc.questions.map((q, i) => <li key={i}>{q.question}</li>)}</ol>
              {w ? <WaitingNote id={w.id} /> : state.can.change && <div className="actions left"><a className="primary" href={`#${at(`products/edit/${r.code}`)}`}>Edit</a></div>}
            </div>; }} />)}
      {tab === "quiz" && <>
        <p className={`status ${state.quiz.doc.enabled ? "ok" : ""}`}><strong>The “Not sure what fits?” quiz is {state.quiz.doc.enabled ? "on" : "off"}.</strong> It asks {state.quiz.doc.questions.length} questions.</p>
        <List id="quiz-results" label="Results" items={state.quiz.doc.buckets} rowKey={(b) => b.label} empty="No results set."
          columns={[{ key: "label", label: "Result", sort: (b) => b.label, cell: (b) => <strong>{b.label}</strong> }, { key: "products", label: "Recommends", cell: (b) => b.products.map((c) => row(c)?.doc.label ?? c).join(", ") }]} />
      </>}
      {tab === "history" && <History id="products-history" items={history(state)} />}
    </Page>
  );
}

function history(state: State): Entry[] {
  const name = (code: string) => state.products.find((p) => p.code === code)?.doc.label ?? code;
  return [
    ...state.requests.filter((r) => r.status !== "pending").map((r) => ({ id: r.id, title: r.new_doc.label, outcome: r.status, by: r.checker, asked: r.maker, when: r.decided_at ?? r.created_at,
      reason: r.reason, note: r.decision_note, body: <ul className="bullets">{describe(r).map((d) => <li key={d}>{d}</li>)}</ul> })),
    ...state.history.map((h) => ({ id: `c${h.id}`, title: h.resource === "global" ? "All products" : h.resource === "quiz" ? "Quiz" : name(h.resource), outcome: ACTIONS[h.action] ?? h.action,
      by: h.actor, asked: h.requested_by, when: h.at, reason: h.reason })),
  ];
}

function Reorder({ country, codes, rows, onChange, onDone }: {
  country: string; codes: string[]; rows: ProductRow[]; onChange: (c: string[]) => void; onDone: (s?: State) => void;
}) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const label = (c: string) => rows.find((r) => r.code === c)?.doc.label ?? c;
  const move = (i: number, d: -1 | 1) => { const x = [...codes]; const [c] = x.splice(i, 1); x.splice(i + d, 0, c!); onChange(x); };
  return (
    <div className="panel">
      <ol>{codes.map((c, i) => (
        <li key={c} className="row"><span>{label(c)}</span>
          <span className="actions">
            <button className="ghost" disabled={i === 0} onClick={() => move(i, -1)} aria-label={`Move ${label(c)} up`}>↑</button>
            <button className="ghost" disabled={i === codes.length - 1} onClick={() => move(i, 1)} aria-label={`Move ${label(c)} down`}>↓</button>
          </span></li>
      ))}</ol>
      <div className="fld"><label htmlFor="order-reason">Reason</label>
        <textarea id="order-reason" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} /></div>
      {error && <p className="fatal" role="alert">{error}</p>}
      <div className="actions">
        <button className="ghost" onClick={() => onDone()} disabled={busy}>Cancel</button>
        <button className="primary" disabled={busy || reason.trim().length < MIN_REASON} onClick={async () => {
          setBusy(true); setError("");
          try { onDone(await reorder(country, codes, reason.trim())); } catch (e) { setError(e instanceof Error ? e.message : "Could not save"); setBusy(false); }
        }}>Save order</button>
      </div>
    </div>
  );
}
