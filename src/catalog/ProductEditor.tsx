import { useMemo, useState } from "react";
import { MIN_REASON } from "../../api/_lib/checks";
import { COLORS, currenciesFor, ICON_NAMES, READS_PAY, PRODUCT_TYPES, needsApproval, productProblems,
  type CatalogProduct, type CatalogQuestion, type CatalogQuiz, type ProductPage, type QuestionType } from "./schema";
import { LinesBox } from "./ListBox";
import { currencies, money } from "./describe";
import { QuestionCard, QUESTION_TYPE_OPTIONS, blankQuestion } from "./QuestionCard";
import { saveProduct, deleteProduct, type ProductRow, type State } from "./api";

const TYPE_NAMES: Record<string, string> = {
  personal_loan: "Personal loan", sme_loan: "SME loan", mortgage: "Home loan", fixed_deposit: "Fixed deposit",
  investment_account: "Investment account", business_loan: "Business loan", credit_card: "Credit card", leasing: "Vehicle / leasing",
  overdraft: "Overdraft", equities: "Listed shares", unit_trust: "Unit trusts", savings_plan: "Monthly plan",
  government_bonds: "Government bonds", offshore_investment: "Offshore investment", savings_account: "Savings account",
  business_account: "Business account",
};
export const typeName = (t: string) => TYPE_NAMES[t] ?? t;
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").replace(/^[^a-z]+/, "").slice(0, 40);

/** Repaid in instalments, so a monthly cost can be shown (same list as the app's database). */
const LOANS = new Set<string>(["personal_loan", "mortgage", "leasing", "sme_loan", "business_loan"]);

/** A new product, switched off until it is ready and a second admin switches it on. */
function blankProduct(home: string): CatalogProduct {
  return {
    code: "", productType: "personal_loan", active: false, label: "", hint: "", icon: "Wallet", color: "ficium",
    minAmount: 10_000, maxAmount: 1_000_000, defaultAmount: 100_000, minTerm: 6, maxTerm: 60, defaultTerm: 24,
    typicalMaxFinancedPct: 80, aliases: [],
    questions: [blankQuestion("amount", 1, home), blankQuestion("term", 2, home)],
  };
}

/** Today in Mauritius, as a date box wants it. */
const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "Indian/Mauritius" });

/** An info page with nothing written on it is no page: a product that is off can wait for one. */
const withoutBlankPage = (p: CatalogProduct): CatalogProduct => {
  const i = p.info;
  return i && !i.about.trim() && ![i.who, i.rules, i.papers, i.watch].some((l) => l.length) ? { ...p, info: undefined } : p;
};

/** Every field name a saved product already sends to banks. */
function savedKeys(p: CatalogProduct | null): Set<string> {
  const out = new Set<string>();
  for (const q of p?.questions ?? []) {
    out.add(q.key);
    for (const g of q.groups ?? []) out.add(g.key);
    if (q.costKey) out.add(q.costKey);
  }
  return out;
}

export function ProductEditor({ row, state, onSaved, onCancel }: {
  row: ProductRow | null; state: State; onSaved: (s: State) => void; onCancel: () => void;
}) {
  const original = row?.doc ?? null, home = state.currency, CURRENCIES = currenciesFor(home);
  const [p, setP] = useState<CatalogProduct>(() => structuredClone(original ?? blankProduct(home)));
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const locked = useMemo(() => savedKeys(original), [original]);

  const others = state.products.map((r) => r.doc);
  const doc = withoutBlankPage(p);
  const problems = productProblems(doc, others, state.quiz.doc as CatalogQuiz, home);
  const approval = needsApproval(original, doc, home);
  const isNew = !row;
  const set = (patch: Partial<CatalogProduct>) => setP((x) => ({ ...x, ...patch }));
  const num = (k: keyof CatalogProduct) => (e: React.ChangeEvent<HTMLInputElement>) =>
    set({ [k]: e.target.value === "" ? 0 : Math.round(Number(e.target.value)) } as Partial<CatalogProduct>);
  const page: ProductPage = p.info ?? { about: "", who: [], rules: [], papers: [], watch: [], checkedOn: today() };
  const setPage = (patch: Partial<ProductPage>) => set({ info: { ...page, ...patch } });
  const setQ = (i: number, q: CatalogQuestion) => set({ questions: p.questions.map((x, j) => j === i ? q : x) });
  const moveQ = (i: number, d: -1 | 1) => {
    const qs = [...p.questions]; const [q] = qs.splice(i, 1); qs.splice(i + d, 0, q!); set({ questions: qs });
  };
  const run = async (f: () => Promise<State>) => {
    setBusy(true); setError("");
    try { onSaved(await f()); } catch (e) { setError(e instanceof Error ? e.message : "Could not save"); } finally { setBusy(false); }
  };

  return (
    <section className="panel" aria-label={isNew ? "New product" : `Edit ${original?.label}`}>
      <div className="form">
        <h2>Basics</h2>
        <div className="two">
          <div className="fld"><label htmlFor="p-label">Name borrowers see</label>
            <input id="p-label" value={p.label} maxLength={40}
              onChange={(e) => set({ label: e.target.value, ...(isNew ? { code: slug(e.target.value) } : {}) })} /></div>
          <div className="fld"><label htmlFor="p-code">Code</label>
            <input id="p-code" value={p.code} disabled={!isNew} onChange={(e) => set({ code: slug(e.target.value) })} />
            <span className="hint">{isNew ? "Used in links and history. It can't change later." : "Fixed."}</span></div>
        </div>
        <div className="fld"><label htmlFor="p-hint">One-line description</label>
          <input id="p-hint" value={p.hint} maxLength={160} onChange={(e) => set({ hint: e.target.value })} /></div>
        <div className="two">
          <div className="fld"><label htmlFor="p-type">Product type banks receive</label>
            <select id="p-type" value={p.productType} disabled={!isNew}
              onChange={(e) => set({ productType: e.target.value as CatalogProduct["productType"] })}>
              {PRODUCT_TYPES.map((t) => <option key={t} value={t}>{typeName(t)}</option>)}
            </select>
            {!isNew && <span className="hint">Fixed: banks and scoring read it. Make a new product to offer another type.</span>}</div>
          <div className="fld"><label htmlFor="p-icon">Icon</label>
            <select id="p-icon" value={p.icon} onChange={(e) => set({ icon: e.target.value as CatalogProduct["icon"] })}>
              {ICON_NAMES.map((i) => <option key={i} value={i}>{i}</option>)}
            </select></div>
          <div className="fld"><label htmlFor="p-color">Colour</label>
            <select id="p-color" value={p.color} onChange={(e) => set({ color: e.target.value as CatalogProduct["color"] })}>
              {Object.keys(COLORS).map((c) => <option key={c} value={c}>{c}</option>)}
            </select></div>
        </div>
        <label className="check"><input type="checkbox" checked={p.active} onChange={(e) => set({ active: e.target.checked })} />
          Offered to borrowers</label>
        <label className="check"><input type="checkbox" checked={p.home ?? false} onChange={(e) => set({ home: e.target.checked })} />
          Has a tile on Home, while it is offered</label>

        <h2>Info page</h2>
        <p className="hint">Clients read this before the first question. No rates and no returns: only a bank's offer has one.</p>
        <div className="fld"><label htmlFor="p-about">What it is</label>
          <textarea id="p-about" rows={3} maxLength={400} value={page.about} onChange={(e) => setPage({ about: e.target.value })} /></div>
        <LinesBox id="p-who" label="Who can ask, one per line" value={page.who} onChange={(who) => setPage({ who })} />
        <LinesBox id="p-rules" label="Main rules, one per line" value={page.rules} onChange={(rules) => setPage({ rules })} />
        <LinesBox id="p-papers" label="Papers to have ready, one per line" value={page.papers} onChange={(papers) => setPage({ papers })} />
        <LinesBox id="p-watch" label="Before you decide, one per line" value={page.watch} onChange={(watch) => setPage({ watch })} />
        <div className="two">
          <div className="fld"><label htmlFor="p-source">Source of the rules (optional)</label>
            <input id="p-source" maxLength={80} placeholder="The central bank" value={page.source ?? ""} onChange={(e) => setPage({ source: e.target.value || undefined })} />
            <span className="hint">Clients see: "Source: …".</span></div>
          <div className="fld"><label htmlFor="p-checked">Last checked on</label>
            <input id="p-checked" type="date" max={today()} value={page.checkedOn} onChange={(e) => setPage({ checkedOn: e.target.value })} />
            <span className="hint">Change it only after checking the rules again.</span></div>
        </div>

        <h2>Limits</h2>
        <div className="two">
          <div className="fld"><label htmlFor="p-min">Smallest amount ({home})</label><input id="p-min" type="number" min={0} value={p.minAmount} onChange={num("minAmount")} /></div>
          <div className="fld"><label htmlFor="p-max">Largest amount ({home})</label><input id="p-max" type="number" min={1} value={p.maxAmount} onChange={num("maxAmount")} /></div>
          <div className="fld"><label htmlFor="p-def">Starting amount ({home})</label><input id="p-def" type="number" min={0} value={p.defaultAmount} onChange={num("defaultAmount")} /></div>
        </div>
        <fieldset className="fld" style={{ border: 0, padding: 0, margin: 0 }}><legend>Currencies clients can choose</legend>
          {CURRENCIES.map((c) => (
            <label key={c} className="check"><input type="checkbox" checked={(p.currencies ?? [home]).includes(c)}
              onChange={(e) => set({ currencies: CURRENCIES.filter((x) => (x === c ? e.target.checked : (p.currencies ?? [home]).includes(x))) })} /> {c}</label>
          ))}
          <span className="hint">The list next to the amount. It starts on the client's own. The amounts above stay in {home} and are
            converted at the day's rate; a currency without a recent rate is left out.</span></fieldset>
        {READS_PAY.has(p.productType) && (p.currencies ?? [home]).some((c) => c !== home) && <>
          <div className="fld"><label htmlFor="p-fxrule">Which one a client can choose</label>
            <select id="p-fxrule" value={p.currencyRule ?? "any"} onChange={(e) => set({ currencyRule: e.target.value as CatalogProduct["currencyRule"] })}>
              <option value="pay">Same as their salary only</option>
              <option value="pay_or_mur">Same as their salary, or {home}</option>
              <option value="any">Any of the currencies above</option>
            </select>
            <span className="hint">They repay in the same currency. Paid in a currency that isn't ticked, or has no recent rate: {home}, with the warning below.
              A looser choice needs a second admin.</span></div>
          <div className="fld"><label htmlFor="p-fxnote">Exchange rate warning (optional)</label>
            <textarea id="p-fxnote" rows={2} maxLength={240} value={p.currencyNote ?? ""} onChange={(e) => set({ currencyNote: e.target.value || undefined })}
              placeholder={`You are paid in EUR and would repay in ${home}. If the exchange rate moves, your repayments can take more of your pay.`} />
            <span className="hint">Shown when the loan is not in the currency of the client's pay. Left empty, the app uses the words above with the client's own currencies.</span></div>
        </>}
        <div className="two">
          <div className="fld"><label htmlFor="p-tmin">Shortest term (months)</label><input id="p-tmin" type="number" min={1} value={p.minTerm} onChange={num("minTerm")} /></div>
          <div className="fld"><label htmlFor="p-tmax">Longest term (months)</label><input id="p-tmax" type="number" min={1} value={p.maxTerm} onChange={num("maxTerm")} /></div>
          <div className="fld"><label htmlFor="p-tdef">Starting term (months)</label><input id="p-tdef" type="number" min={1} value={p.defaultTerm} onChange={num("defaultTerm")} /></div>
        </div>
        <div className="two">
          <div className="fld"><label htmlFor="p-pct">Suggest a bigger contribution above (% financed)</label>
            <input id="p-pct" type="number" min={1} max={100} value={p.typicalMaxFinancedPct} onChange={num("typicalMaxFinancedPct")} />
            <span className="hint">Only used by the price, financing and contribution step.</span></div>
          <div className="fld"><label htmlFor="p-alias">Link words (comma-separated)</label>
            <input id="p-alias" value={p.aliases.join(", ")}
              onChange={(e) => set({ aliases: e.target.value.split(",").map((x) => x.trim().toLowerCase()).filter(Boolean) })} />
            <span className="hint">So /requests/new?type=word opens this product.</span></div>
        </div>
        {LOANS.has(p.productType) && <div className="two">
          <div className="fld"><label htmlFor="p-rate">Example rate (% a year)</label>
            <input id="p-rate" type="number" min={0.1} max={60} step={0.05} placeholder="9" value={p.exampleRatePct ?? ""}
              onChange={(e) => set({ exampleRatePct: e.target.value === "" ? undefined : Number(e.target.value) })} />
            <span className="hint">Shows clients and banks what share of the pay this loan would take. Always labelled as an example. Not a price.</span></div>
          <div className="fld"><label htmlFor="p-share">Most of the pay that loans may take (%, optional)</label>
            <input id="p-share" type="number" min={10} max={100} value={p.maxPaySharePct ?? ""}
              onChange={(e) => set({ maxPaySharePct: e.target.value === "" ? undefined : Math.round(Number(e.target.value)) })} />
            <span className="hint">All the client's loans together, this one included. The app marks offers up to it "Fits your pay"; it blocks nothing. Empty: not checked. Raising it needs a second admin.</span></div>
        </div>}
        <p className="hint">The database refuses a request outside these limits too, not just the app.</p>

        <h2>Questions, in order</h2>
        <ul className="stack" style={{ listStyle: "none" }}>
          {p.questions.map((q, i) => (
            <QuestionCard key={i} home={home} q={q} n={i + 1} lockedKeys={locked}
              locked={q.type !== "amount" && q.type !== "term" && q.type !== "financing" && q.type !== "choices" && locked.has(q.key)}
              onChange={(x) => setQ(i, x)} onMove={(d) => moveQ(i, d)}
              onRemove={() => set({ questions: p.questions.filter((_, j) => j !== i) })}
              first={i === 0} last={i === p.questions.length - 1} />
          ))}
        </ul>
        <div className="fld"><label htmlFor="p-addq">Add a question</label>
          <select id="p-addq" value="" onChange={(e) => {
            if (!e.target.value) return;
            set({ questions: [...p.questions, blankQuestion(e.target.value as QuestionType, p.questions.length + 1, home)] });
          }}>
            <option value="">Choose the kind of question…</option>
            {QUESTION_TYPE_OPTIONS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select></div>

        <h2>Preview</h2>
        <Preview p={doc} home={home} />

        {problems.length > 0 && (
          <div className="confirm grave" role="alert">
            <strong>Fix before saving</strong>
            <ul>{problems.map((m) => <li key={m}>{m}</li>)}</ul>
          </div>
        )}
        {approval && problems.length === 0 && (
          <p className="consequence">{original?.active
            ? "This widens the limits of a product on offer, or raises how much of the pay loans may take, so a second admin must approve it before it applies."
            : "This switches the product on, so a second admin must approve it before borrowers see it."}</p>
        )}
        <div className="fld"><label htmlFor="p-reason">Reason</label>
          <textarea id="p-reason" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} /></div>
        {error && <p className="fatal" role="alert">{error}</p>}
        <div className="actions">
          {row && !confirmDelete && <button className="ghost destructive-ghost" disabled={busy} onClick={() => setConfirmDelete(true)}>Delete product</button>}
          <button className="ghost" onClick={onCancel} disabled={busy}>Cancel</button>
          <button className="primary" disabled={busy || problems.length > 0 || reason.trim().length < MIN_REASON}
            onClick={() => run(() => saveProduct(state.country, doc, row?.version ?? 0, reason.trim(), approval))}>
            {busy ? "Saving…" : approval ? "Ask for approval" : "Save"}
          </button>
        </div>
        {row && confirmDelete && (
          <div className="confirm grave">
            <p>Delete <strong>{row.doc.label}</strong>? Borrowers stop seeing it at once. Requests already posted are not affected.
              Switching it off instead keeps it for later.</p>
            <div className="actions">
              <button className="ghost" onClick={() => setConfirmDelete(false)} disabled={busy}>Keep it</button>
              <button className="primary" disabled={busy || reason.trim().length < MIN_REASON}
                onClick={() => run(() => deleteProduct(state.country, row, reason.trim()))}>Yes, delete it</button>
            </div>
            {reason.trim().length < MIN_REASON && <p className="hint">Give a reason above first.</p>}
          </div>
        )}
      </div>
    </section>
  );
}

/** What the borrower will see, step by step. */
function Preview({ p, home }: { p: CatalogProduct; home: string }) {
  const amount = (n: number) => money(n, home);
  return (
    <ol className="timeline" aria-label="What the borrower sees">
      <li><p><strong>Info page</strong></p>
        <p className="muted">{p.info ? <>{p.info.about} Then who can ask, the main rules, the papers to have ready and what to know first.</> : "Not written yet."}</p></li>
      {p.questions.map((q, i) => (
        <li key={i}>
          <p><strong>{q.question}</strong>{q.subtext && <span className="muted"> — {q.subtext}</span>}</p>
          <p className="muted">
            {q.type === "amount" && <>Slider from {amount(p.minAmount)} to {amount(p.maxAmount)}, starting at {amount(p.defaultAmount)}. {currencies(p, home)}</>}
            {q.type === "term" && <>Slider from {p.minTerm} to {p.maxTerm} months, starting at {p.defaultTerm}</>}
            {q.type === "select" && <>Pick one: {(q.options ?? []).join(" · ")}{q.required === false && " (can skip)"}</>}
            {q.type === "text" && <>Free text{q.placeholder && <>, e.g. "{q.placeholder}"</>}{q.required === false && " (can skip)"}</>}
            {q.type === "number" && <>A number{q.placeholder && <>, e.g. {q.placeholder}</>}{q.required === false && " (can skip)"}</>}
            {q.type === "choices" && (q.groups ?? []).map((g) => <span key={g.key}>{g.label}: {g.options.join(" · ")}. </span>)}
            {q.type === "financing" && <>{q.costLabel || "Price"}, then financing ({amount(p.minAmount)} to {amount(p.maxAmount)}) and own contribution, always adding up. {currencies(p, home)}
              {q.financeWhen && <>; only when {q.financeWhen.key} is {q.financeWhen.values.join(" or ")}, otherwise "{q.fallbackQuestion || "How much do you need?"}"</>}</>}
          </p>
        </li>
      ))}
      <li><p><strong>Review and post</strong></p></li>
    </ol>
  );
}
