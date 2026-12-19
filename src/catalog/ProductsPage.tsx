import { useEffect, useState } from "react";
import { MIN_REASON } from "../../api/_lib/checks";
import { load, decide, reorder, type ProductRow, type Request, type State } from "./api";
import { ProductEditor, typeName } from "./ProductEditor";
import { QuizEditor } from "./QuizEditor";
import type { CatalogProduct } from "./schema";

const fmt = (iso: string) => new Date(iso).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" });
const mur = (n: number) => `MUR ${new Intl.NumberFormat("en-MU").format(n)}`;
const ACTIONS: Record<string, string> = {
  "catalog.product_saved": "saved", "catalog.product_deleted": "deleted", "catalog.reordered": "reordered the products",
  "catalog.quiz_saved": "changed the quiz", "catalog.change_requested": "asked for approval",
  "catalog.change_approved": "approved", "catalog.change_rejected": "rejected", "catalog.change_withdrawn": "withdrew",
  "catalog.change_expired": "expired",
};

/**
 * Setup > Products: every product a borrower can ask for, its limits and
 * questions, and the "Not sure what fits?" quiz. Changes reach the app within a
 * minute. Switching a product on, or widening its limits, needs a second admin.
 */
export default function ProductsPage() {
  const [state, setState] = useState<State | null>(null);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState<string | "new" | "quiz" | null>(null);
  const [ordering, setOrdering] = useState<string[] | null>(null);

  useEffect(() => { load().then(setState).catch((e) => setError(e.message)); }, []);

  if (error && !state) return <main className="shell"><p className="fatal" role="alert">{error}</p></main>;
  if (!state) return <main className="shell"><p className="muted">Loading products…</p></main>;

  const pending = state.requests.filter((r) => r.status === "pending");
  const closed = state.requests.filter((r) => r.status !== "pending");
  const saved = (s: State) => { setState(s); setEditing(null); setError(""); };
  const row = (code: string) => state.products.find((p) => p.code === code);

  if (editing === "quiz") return <main className="shell"><QuizEditor state={state} onSaved={saved} onCancel={() => setEditing(null)} /></main>;
  if (editing) return (
    <main className="shell">
      <ProductEditor key={editing} row={editing === "new" ? null : row(editing) ?? null} state={state}
        onSaved={saved} onCancel={() => setEditing(null)} />
    </main>
  );

  return (
    <main className="shell">
      <header className="page-head">
        <h1>Products</h1>
        <p className="muted">What borrowers can ask for, the questions each product asks, and the quiz.
          Changes reach the app within a minute. Switching a product on, or widening its limits, needs a second admin.
          Catalogue version {state.published_version}.</p>
      </header>
      {error && <p className="fatal" role="alert">{error}</p>}

      {pending.length > 0 && (
        <section className="history">
          <h2>Waiting for approval</h2>
          <ul className="board">
            {pending.map((r) => <Waiting key={r.id} r={r} canApprove={state.can.approve} onDone={setState} />)}
          </ul>
        </section>
      )}

      <section className="history">
        <div className="row">
          <h2>Products, in the order borrowers see them</h2>
          {state.can.change && !ordering && (
            <div className="actions">
              <button className="ghost" onClick={() => setOrdering(state.products.map((p) => p.code))}>Change order</button>
              <button className="primary" onClick={() => setEditing("new")}>New product</button>
            </div>
          )}
        </div>
        {ordering
          ? <Reorder codes={ordering} rows={state.products} onChange={setOrdering}
              onDone={(s) => { setOrdering(null); if (s) setState(s); }} />
          : (
            <table className="table">
              <thead><tr><th>Product</th><th>Type</th><th className="num">Amount</th><th className="num">Term</th><th>Questions</th><th></th></tr></thead>
              <tbody>
                {state.products.map((r) => {
                  const p = r.doc;
                  const waiting = pending.some((x) => x.code === r.code);
                  return (
                    <tr key={r.code}>
                      <td><strong>{p.label}</strong> <span className={`pill ${p.active ? "ok" : ""}`}>{p.active ? "Offered" : "Off"}</span>
                        {waiting && <span className="pill warn">Waiting</span>}
                        <div className="muted">{p.code}{p.aliases.length > 0 && <> · links: {p.aliases.join(", ")}</>}</div></td>
                      <td>{typeName(p.productType)}</td>
                      <td className="num">{mur(p.minAmount)} – {mur(p.maxAmount)}</td>
                      <td className="num">{p.minTerm}–{p.maxTerm} mo</td>
                      <td>{p.questions.length}</td>
                      <td>{state.can.change && !waiting && <button className="ghost" onClick={() => setEditing(r.code)}>Edit</button>}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
      </section>

      <section className="history">
        <div className="row">
          <h2>"Not sure what fits?" quiz {state.quiz.doc.enabled ? <span className="pill ok">On</span> : <span className="pill">Off</span>}</h2>
          {state.can.change && <div className="actions"><button className="ghost" onClick={() => setEditing("quiz")}>Edit quiz</button></div>}
        </div>
        <p className="muted">{state.quiz.doc.questions.length} questions · results: {state.quiz.doc.buckets.map((b) =>
          `${b.label} (${b.products.map((c) => row(c)?.doc.label ?? c).join(", ")})`).join("; ")}</p>
      </section>

      {closed.length > 0 && (
        <section className="history">
          <h2>Requests (last 30 days)</h2>
          <ul>{closed.map((r) => (
            <li key={r.id}><p><strong>{r.new_doc.label}</strong>: {r.status}{r.checker && <> by {r.checker}</>}{r.decision_note && <> — {r.decision_note}</>}</p>
              <p className="muted">Asked by {r.maker}, {fmt(r.created_at)}: {r.reason}</p></li>
          ))}</ul>
        </section>
      )}

      <section className="history">
        <h2>Change history</h2>
        {state.history.length === 0 ? <p className="muted">No changes yet.</p> : (
          <ul>{state.history.map((h) => (
            <li key={h.id}><p><strong>{h.actor}</strong> {ACTIONS[h.action] ?? h.action}
              {h.resource !== "global" && h.resource !== "quiz" && <> {row(h.resource)?.doc.label ?? h.resource}</>}
              {h.requested_by && <> (asked by {h.requested_by})</>}, {fmt(h.at)}</p>
              {h.reason && <p className="muted">{h.reason}</p>}</li>
          ))}</ul>
        )}
      </section>
    </main>
  );
}

/** What a request changes, in a sentence or two. */
function describe(r: Request): string[] {
  const n: CatalogProduct = r.new_doc; const o = r.current_doc;
  const out: string[] = [];
  if (!o) out.push(`New product, offered from ${mur(n.minAmount)} to ${mur(n.maxAmount)}, ${n.minTerm}–${n.maxTerm} months.`);
  else {
    if (n.active && !o.active) out.push("Switches the product on.");
    if (n.minAmount !== o.minAmount || n.maxAmount !== o.maxAmount) out.push(`Amount ${mur(o.minAmount)}–${mur(o.maxAmount)} → ${mur(n.minAmount)}–${mur(n.maxAmount)}.`);
    if (n.minTerm !== o.minTerm || n.maxTerm !== o.maxTerm) out.push(`Term ${o.minTerm}–${o.maxTerm} → ${n.minTerm}–${n.maxTerm} months.`);
    if (JSON.stringify(n.questions) !== JSON.stringify(o.questions)) out.push("Also changes the questions.");
  }
  return out;
}

function Waiting({ r, canApprove, onDone }: { r: Request; canApprove: boolean; onDone: (s: State) => void }) {
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const act = async (op: "approve" | "reject" | "withdraw") => {
    setBusy(true); setError("");
    try { onDone(await decide(op, r, note.trim() || undefined)); }
    catch (e) { setError(e instanceof Error ? e.message : "Could not save"); }
    finally { setBusy(false); }
  };
  return (
    <li className="breaker on">
      <div className="text">
        <h2>{r.new_doc.label}</h2>
        <ul>{describe(r).map((d) => <li key={d}>{d}</li>)}</ul>
        <p className="muted">Asked by {r.maker}, {fmt(r.created_at)}: {r.reason} · expires {fmt(r.expires_at)}</p>
      </div>
      <div className="confirm">
        {!r.mine && canApprove && <label>Note (required to reject)<textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} /></label>}
        {error && <p className="fatal" role="alert">{error}</p>}
        <div className="actions">
          {r.mine && <button className="ghost" disabled={busy} onClick={() => act("withdraw")}>Withdraw</button>}
          {!r.mine && canApprove && <>
            <button className="ghost destructive-ghost" disabled={busy || note.trim().length < MIN_REASON} onClick={() => act("reject")}>Reject</button>
            <button className="primary" disabled={busy} onClick={() => act("approve")}>Approve</button>
          </>}
          {!r.mine && !canApprove && <p className="muted">Waiting for an admin who can approve.</p>}
        </div>
      </div>
    </li>
  );
}

function Reorder({ codes, rows, onChange, onDone }: {
  codes: string[]; rows: ProductRow[]; onChange: (c: string[]) => void; onDone: (s?: State) => void;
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
          try { onDone(await reorder(codes, reason.trim())); } catch (e) { setError(e instanceof Error ? e.message : "Could not save"); setBusy(false); }
        }}>Save order</button>
      </div>
    </div>
  );
}
