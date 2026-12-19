import { useState } from "react";
import { MIN_REASON } from "../../api/_lib/checks";
import { quizProblems, type CatalogProduct, type CatalogQuiz } from "./schema";
import { saveQuiz, type State } from "./api";

/** "Under 1 year = 1" lines <-> [{ label, score }] */
const toLines = (o: { label: string; score: number }[]) => o.map((x) => `${x.label} = ${x.score}`).join("\n");
const fromLines = (s: string) => s.split("\n").map((l) => l.trim()).filter(Boolean).map((l) => {
  const i = l.lastIndexOf("=");
  return i < 0 ? { label: l, score: 0 } : { label: l.slice(0, i).trim(), score: Number(l.slice(i + 1).trim()) || 0 };
});

/** The "Not sure what fits?" quiz: its questions, scores, and which products each result recommends. */
export function QuizEditor({ state, onSaved, onCancel }: { state: State; onSaved: (s: State) => void; onCancel: () => void }) {
  const [q, setQ] = useState<CatalogQuiz>(() => structuredClone(state.quiz.doc));
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const products: CatalogProduct[] = state.products.map((r) => r.doc);
  const problems = quizProblems(q, products);
  const setQuestion = (i: number, patch: Partial<CatalogQuiz["questions"][number]>) =>
    setQ((x) => ({ ...x, questions: x.questions.map((y, j) => j === i ? { ...y, ...patch } : y) }));
  const setBucket = (i: number, patch: Partial<CatalogQuiz["buckets"][number]>) =>
    setQ((x) => ({ ...x, buckets: x.buckets.map((y, j) => j === i ? { ...y, ...patch } : y) }));

  const save = async () => {
    setBusy(true); setError("");
    try { onSaved(await saveQuiz(q, state.quiz.version, reason.trim())); }
    catch (e) { setError(e instanceof Error ? e.message : "Could not save"); }
    finally { setBusy(false); }
  };

  return (
    <section className="panel" aria-label="Edit the quiz">
      <div className="form">
        <h2>"Not sure what fits?" quiz</h2>
        <label className="check"><input type="checkbox" checked={q.enabled} onChange={(e) => setQ({ ...q, enabled: e.target.checked })} />
          Offer the quiz to borrowers</label>

        <h2>Questions</h2>
        {q.questions.map((x, i) => (
          <div key={i} className="confirm">
            <div className="fld"><label htmlFor={`qq${i}`}>Question {i + 1}</label>
              <input id={`qq${i}`} value={x.question} maxLength={200} onChange={(e) => setQuestion(i, { question: e.target.value })} /></div>
            <div className="fld"><label htmlFor={`qs${i}`}>Help text (optional)</label>
              <input id={`qs${i}`} value={x.subtext ?? ""} maxLength={300} onChange={(e) => setQuestion(i, { subtext: e.target.value || undefined })} /></div>
            <div className="fld"><label htmlFor={`qo${i}`}>Answers with their score, one per line ("Answer = 2")</label>
              <textarea id={`qo${i}`} rows={4} value={toLines(x.options)} onChange={(e) => setQuestion(i, { options: fromLines(e.target.value) })} /></div>
            {q.questions.length > 1 && (
              <div className="actions"><button className="ghost destructive-ghost"
                onClick={() => setQ({ ...q, questions: q.questions.filter((_, j) => j !== i) })}>Remove question</button></div>
            )}
          </div>
        ))}
        {q.questions.length < 8 && (
          <div className="actions"><button className="ghost" onClick={() => setQ({ ...q, questions: [...q.questions,
            { key: `question_${q.questions.length + 1}`, question: "New question", options: [{ label: "Answer 1", score: 1 }, { label: "Answer 2", score: 2 }] }] })}>
            Add a question</button></div>
        )}

        <h2>Results (lowest score first)</h2>
        <p className="hint">A borrower's total score lands in the first result whose "up to" it doesn't pass. The last result takes the rest.</p>
        {q.buckets.map((b, i) => {
          const last = i === q.buckets.length - 1;
          return (
            <div key={i} className="confirm">
              <div className="two">
                <div className="fld"><label htmlFor={`bl${i}`}>Result {i + 1}</label>
                  <input id={`bl${i}`} value={b.label} maxLength={60} onChange={(e) => setBucket(i, { label: e.target.value })} /></div>
                <div className="fld"><label htmlFor={`bu${i}`}>Up to score</label>
                  <input id={`bu${i}`} type="number" disabled={last} value={last ? "" : b.upToScore ?? ""}
                    placeholder={last ? "every remaining score" : ""}
                    onChange={(e) => setBucket(i, { upToScore: e.target.value === "" ? null : Number(e.target.value) })} /></div>
              </div>
              <div className="fld"><label htmlFor={`bb${i}`}>What it says</label>
                <input id={`bb${i}`} value={b.blurb} maxLength={300} onChange={(e) => setBucket(i, { blurb: e.target.value })} /></div>
              <fieldset className="fld"><legend>Recommends (up to 6)</legend>
                {products.map((p) => (
                  <label key={p.code} className="check">
                    <input type="checkbox" checked={b.products.includes(p.code)}
                      onChange={(e) => setBucket(i, { products: e.target.checked ? [...b.products, p.code] : b.products.filter((c) => c !== p.code) })} />
                    {p.label}{!p.active && <span className="muted"> (switched off)</span>}
                  </label>
                ))}
              </fieldset>
            </div>
          );
        })}

        {problems.length > 0 && (
          <div className="confirm grave" role="alert"><strong>Fix before saving</strong>
            <ul>{problems.map((m) => <li key={m}>{m}</li>)}</ul></div>
        )}
        <div className="fld"><label htmlFor="quiz-reason">Reason</label>
          <textarea id="quiz-reason" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} /></div>
        {error && <p className="fatal" role="alert">{error}</p>}
        <div className="actions">
          <button className="ghost" onClick={onCancel} disabled={busy}>Cancel</button>
          <button className="primary" onClick={save}
            disabled={busy || problems.length > 0 || reason.trim().length < MIN_REASON}>{busy ? "Saving…" : "Save quiz"}</button>
        </div>
      </div>
    </section>
  );
}
