import { useState } from "react";
import { ChevronRight } from "lucide-react";
import type { CatalogQuestion, QuestionType } from "./schema";

const TYPE_LABEL: Record<QuestionType, string> = {
  amount: "Amount (slider)",
  term: "Term (slider)",
  select: "Pick one",
  text: "Free text",
  number: "Number",
  choices: "Several pick-one questions on one page",
  financing: "Price, financing and own contribution",
};
export const QUESTION_TYPE_OPTIONS = Object.entries(TYPE_LABEL) as [QuestionType, string][];

/** A new question of a type, with what that type needs. */
export function blankQuestion(type: QuestionType, n: number): CatalogQuestion {
  switch (type) {
    case "amount":    return { key: "__amount", type, question: "How much do you need?", subtext: "Amount in MUR" };
    case "term":      return { key: "__term", type, question: "Over how many months?" };
    case "financing": return { key: "__amount", type, question: "What does it cost, and how much do you want to finance?",
                               subtext: "Change any figure; the others adjust so they always add up", costKey: "asset_value", costLabel: "Price" };
    case "choices":   return { key: "__what", type, question: "What do you want?", groups: [{ key: `choice_${n}`, label: "Pick one", options: ["Option 1", "Option 2"] }] };
    case "select":    return { key: `question_${n}`, type, question: "New question", options: ["Option 1", "Option 2"], required: true };
    case "number":    return { key: `question_${n}`, type, question: "New question", required: true };
    case "text":      return { key: `question_${n}`, type, question: "New question", required: true };
  }
}

const lines = (s: string) => s.split("\n").map((x) => x.trim()).filter(Boolean);
/** "Refinance = Current property value" lines <-> { Refinance: "Current property value" } */
const pairs = (s: string) => Object.fromEntries(lines(s).map((l) => l.split("=").map((x) => x.trim())).filter((p) => p.length === 2 && p[0] && p[1]));
const unpairs = (o: Record<string, string> | undefined) => Object.entries(o ?? {}).map(([k, v]) => `${k} = ${v}`).join("\n");
const fieldName = (s: string) => s.toLowerCase().replace(/[^a-z0-9_]/g, "_").replace(/^[^a-z]+/, "").slice(0, 40);

/**
 * One question of a product. A field that is already saved keeps its name: banks
 * and scoring read it. Remove the question and add a new one to change it.
 */
export function QuestionCard({ q, n, locked, lockedKeys, onChange, onMove, onRemove, first, last }: {
  q: CatalogQuestion; n: number; locked: boolean; lockedKeys: Set<string>;
  onChange: (q: CatalogQuestion) => void; onMove: (dir: -1 | 1) => void; onRemove: () => void;
  first: boolean; last: boolean;
}) {
  const set = (patch: Partial<CatalogQuestion>) => onChange({ ...q, ...patch });
  const id = (f: string) => `q${n}-${f}`;
  const system = q.type === "amount" || q.type === "term" || q.type === "financing" || q.type === "choices";

  // A saved question starts folded; a new one starts open.
  const [open, setOpen] = useState(!q.question);

  return (
    <li className="panel">
      <div className="row">
        <button type="button" className="row-open" aria-expanded={open} onClick={() => setOpen(!open)}><ChevronRight size={16} className="chev" aria-hidden="true" />
          <span><strong>{n}. {q.question || "(no question yet)"}</strong>
            <span className="sub">{TYPE_LABEL[q.type]}{!system && <>, field <code>{q.key}</code></>}</span></span></button>
        <div className="actions">
          <button className="ghost" onClick={() => onMove(-1)} disabled={first} aria-label={`Move question ${n} up`}>↑</button>
          <button className="ghost" onClick={() => onMove(1)} disabled={last} aria-label={`Move question ${n} down`}>↓</button>
          <button className="ghost destructive-ghost" onClick={onRemove}>Remove</button>
        </div>
      </div>
      {open && <div className="form">
        <div className="two">
          <div className="fld"><label htmlFor={id("type")}>Kind of question</label>
            <select id={id("type")} value={q.type} disabled={locked}
              onChange={(e) => onChange(blankQuestion(e.target.value as QuestionType, n))}>
              {QUESTION_TYPE_OPTIONS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select></div>
          {!system && (
            <div className="fld"><label htmlFor={id("key")}>Field name (what banks receive)</label>
              <input id={id("key")} value={q.key} disabled={locked} onChange={(e) => set({ key: fieldName(e.target.value) })} />
              {locked && <span className="hint">Saved fields keep their name. Remove the question to replace it.</span>}</div>
          )}
        </div>
        <div className="fld"><label htmlFor={id("question")}>Question</label>
          <input id={id("question")} value={q.question} maxLength={200} onChange={(e) => set({ question: e.target.value })} /></div>
        <div className="fld"><label htmlFor={id("subtext")}>Help text (optional)</label>
          <input id={id("subtext")} value={q.subtext ?? ""} maxLength={300} onChange={(e) => set({ subtext: e.target.value || undefined })} /></div>

        {(q.type === "text" || q.type === "number") && (
          <div className="fld"><label htmlFor={id("ph")}>Example shown in the box (optional)</label>
            <input id={id("ph")} value={q.placeholder ?? ""} maxLength={80} onChange={(e) => set({ placeholder: e.target.value || undefined })} /></div>
        )}
        {(q.type === "select" || q.type === "text" || q.type === "number") && (
          <label className="check"><input type="checkbox" checked={q.required !== false}
            onChange={(e) => set({ required: e.target.checked })} /> An answer is required</label>
        )}
        {q.type === "select" && (
          <div className="fld"><label htmlFor={id("opts")}>Answers, one per line</label>
            <textarea id={id("opts")} rows={Math.max(3, (q.options?.length ?? 0) + 1)} value={(q.options ?? []).join("\n")}
              onChange={(e) => set({ options: lines(e.target.value) })} /></div>
        )}

        {q.type === "choices" && (
          <>
            {(q.groups ?? []).map((g, gi) => {
              const setG = (patch: Partial<typeof g>) => set({ groups: q.groups!.map((x, i) => i === gi ? { ...x, ...patch } : x) });
              return (
                <div key={gi} className="confirm">
                  <div className="two">
                    <div className="fld"><label htmlFor={id(`g${gi}l`)}>Group {gi + 1} label</label>
                      <input id={id(`g${gi}l`)} value={g.label} onChange={(e) => setG({ label: e.target.value })} /></div>
                    <div className="fld"><label htmlFor={id(`g${gi}k`)}>Field name</label>
                      <input id={id(`g${gi}k`)} value={g.key} disabled={lockedKeys.has(g.key)} onChange={(e) => setG({ key: fieldName(e.target.value) })} /></div>
                  </div>
                  <div className="fld"><label htmlFor={id(`g${gi}o`)}>Answers, one per line</label>
                    <textarea id={id(`g${gi}o`)} rows={Math.max(3, g.options.length + 1)} value={g.options.join("\n")}
                      onChange={(e) => setG({ options: lines(e.target.value) })} /></div>
                  {(q.groups?.length ?? 0) > 1 && (
                    <div className="actions"><button className="ghost destructive-ghost"
                      onClick={() => set({ groups: q.groups!.filter((_, i) => i !== gi) })}>Remove group</button></div>
                  )}
                </div>
              );
            })}
            {(q.groups?.length ?? 0) < 4 && (
              <div className="actions"><button className="ghost" onClick={() => set({ groups: [...(q.groups ?? []),
                { key: `choice_${n}_${(q.groups?.length ?? 0) + 1}`, label: "Pick one", options: ["Option 1", "Option 2"] }] })}>Add a group</button></div>
            )}
          </>
        )}

        {q.type === "financing" && (
          <>
            <div className="two">
              <div className="fld"><label htmlFor={id("ck")}>Field for the price</label>
                <input id={id("ck")} value={q.costKey ?? ""} disabled={!!q.costKey && lockedKeys.has(q.costKey)}
                  onChange={(e) => set({ costKey: fieldName(e.target.value) })} /></div>
              <div className="fld"><label htmlFor={id("cl")}>Price label</label>
                <input id={id("cl")} value={q.costLabel ?? ""} maxLength={60} onChange={(e) => set({ costLabel: e.target.value || undefined })} /></div>
            </div>
            <p className="hint">The borrower's own contribution is saved as <code>deposit_amount</code>; the financing is the request amount.</p>
            <div className="two">
              <div className="fld"><label htmlFor={id("lk")}>Rename the price by the answer to (field, optional)</label>
                <input id={id("lk")} value={q.costLabels?.key ?? ""}
                  onChange={(e) => set({ costLabels: e.target.value ? { key: fieldName(e.target.value), labels: q.costLabels?.labels ?? {} } : undefined })} /></div>
              <div className="fld"><label htmlFor={id("ll")}>Answer = price label, one per line</label>
                <textarea id={id("ll")} rows={3} value={unpairs(q.costLabels?.labels)} disabled={!q.costLabels}
                  onChange={(e) => q.costLabels && set({ costLabels: { ...q.costLabels, labels: pairs(e.target.value) } })} /></div>
            </div>
            <div className="two">
              <div className="fld"><label htmlFor={id("fk")}>Only for these answers to (field, optional)</label>
                <input id={id("fk")} value={q.financeWhen?.key ?? ""}
                  onChange={(e) => set({ financeWhen: e.target.value ? { key: fieldName(e.target.value), values: q.financeWhen?.values ?? [] } : undefined })} /></div>
              <div className="fld"><label htmlFor={id("fv")}>Answers, one per line</label>
                <textarea id={id("fv")} rows={3} value={(q.financeWhen?.values ?? []).join("\n")} disabled={!q.financeWhen}
                  onChange={(e) => q.financeWhen && set({ financeWhen: { ...q.financeWhen, values: lines(e.target.value) } })} /></div>
            </div>
            {q.financeWhen && (
              <div className="fld"><label htmlFor={id("fq")}>Otherwise ask (a plain amount)</label>
                <input id={id("fq")} value={q.fallbackQuestion ?? ""} maxLength={200} onChange={(e) => set({ fallbackQuestion: e.target.value || undefined })} /></div>
            )}
          </>
        )}
      </div>}
    </li>
  );
}
