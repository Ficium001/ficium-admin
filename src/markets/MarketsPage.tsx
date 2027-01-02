/**
 * App > Countries: where people can sign up to the borrower app. A new country starts closed, with a copy of another's
 * products to check. It opens, and changes once it has been open, only with a second admin. The bank side has its own
 * countries and rules in the admin portal.
 */
import { useState, type FormEvent } from "react";
import { MIN_REASON } from "../../api/_lib/checks";
import { inCountry } from "../catalog/address";
import { money } from "../catalog/describe";
import ChangeTable from "../shared/ChangeTable";
import History, { type Entry } from "../shared/History";
import { useLoad } from "../shared/useLoad";
import List from "../ui/List";
import Page, { Facts, Pending, WaitingNote, useTab } from "../ui/Page";
import { go, useParts } from "../ui/route";
import { add, load, request, save, type Country, type Rules, type State, type Status } from "./api";
import { STATUS, changes, rulesInWords, title } from "./describe";
import { COUNTRY_NAMES, WORLD } from "./world";

const TONE: Record<Status, string> = { draft: "", live: "ok", paused: "warn" };

export default function MarketsPage() {
  const tab = useTab("markets");
  const parts = useParts();
  const { data: state, setData, error, reload } = useLoad(load);
  if (!state) return <Pending id="markets" error={error} retry={reload} />;
  if (parts[1] === "new" && state.can.change) return (
    <Page id="markets" back={{ href: "#markets", label: "Countries" }} title="Add a country" about="It stays closed until its products are ready and a second admin opens it.">
      <AddCountry state={state} onDone={(s) => { setData(s); go("markets"); }} />
    </Page>
  );
  const waiting = (c: Country) => state.requests.find((r) => r.status === "pending" && r.country === c.country);
  return (
    <Page id="markets" tab={tab} actions={tab === "list" && state.can.change && <a className="primary" href="#markets/new">Add a country</a>}>
      {tab === "list" && <List id="markets" label="Countries" items={state.countries} rowKey={(c) => c.country} empty="No countries set up."
        search={(c) => `${c.rules.name} ${c.country} ${c.currency}`} searchHint="Search by country or currency"
        filters={[{ key: "status", label: "Status", options: (Object.keys(STATUS) as Status[]).map((v) => ({ value: v, label: STATUS[v] })), test: (c, v) => c.status === v }]}
        columns={[
          { key: "name", label: "Country", sort: (c) => c.rules.name, cell: (c) => <strong>{c.rules.name}</strong> },
          { key: "status", label: "Status", sort: (c) => c.status, cell: (c) => <span className="pills"><span className={`pill ${TONE[c.status]}`}>{STATUS[c.status]}</span>{waiting(c) && <span className="pill warn">Change waiting</span>}</span> },
          { key: "currency", label: "Currency", sort: (c) => c.currency, cell: (c) => c.currency },
          { key: "products", label: "Products offered", num: true, sort: (c) => c.offered, cell: (c) => `${c.offered} of ${c.products}` },
          { key: "missing", label: "Still missing", sort: (c) => c.missing.length, cell: (c) => c.missing.join(", ") || "Nothing" },
        ]}
        expand={(c, close) => { const w = waiting(c); return <div className="stack">
          <p><a href={`#${inCountry("products/list", c.country)}`}>Products of {c.rules.name}</a></p>
          {w ? <WaitingNote id={w.id} /> : state.can.change ? <EditCountry key={c.version} c={c} onCancel={close} onDone={(s) => { close(); setData(s); }} />
            : <Facts rows={rulesInWords(c.rules, c.currency)} />}
        </div>; }} />}
      {tab === "history" && <History id="markets-history" items={history(state)} />}
    </Page>
  );
}

function history(s: State): Entry[] {
  const name = (code: string) => s.countries.find((c) => c.country === code)?.rules.name ?? code;
  return [
    ...s.requests.filter((r) => r.status !== "pending").map((r) => ({ id: r.id, title: title(r), outcome: r.status, by: r.checker, asked: r.maker, when: r.decided_at,
      reason: r.reason, note: r.decision_note, body: <ChangeTable r={{ change: { rows: changes(r) } }} decided hint={null} /> })),
    // A change that was approved is already there as a request.
    ...s.history.filter((h) => !h.requested_by).map((h) => ({ id: `c${h.id}`, title: name(h.country), outcome: h.action === "market.added" ? "added" : "changed", by: h.actor, when: h.at, reason: h.reason })),
  ];
}

/** The rules as they are typed. */
type Draft = Record<"name" | "timezone" | "id_name" | "dial_code" | "mobile_lengths" | "mobile_starts" | "mobile_example" | "ordinary_salary", string>;
const toDraft = (r: Rules): Draft => ({ name: r.name, timezone: r.timezone, id_name: r.id_name, dial_code: r.dial_code ?? "", mobile_example: r.mobile_example ?? "",
  mobile_lengths: (r.mobile_lengths ?? []).join(", "), mobile_starts: r.mobile_starts.join(", "), ordinary_salary: r.ordinary_salary == null ? "" : String(r.ordinary_salary) });
const listOf = (s: string) => s.split(/[\s,]+/).filter(Boolean);
const toRules = (d: Draft): Rules => {
  const lengths = listOf(d.mobile_lengths).map(Number);
  return { name: d.name.trim(), timezone: d.timezone.trim(), id_name: d.id_name.trim(), dial_code: d.dial_code.replace(/\D/g, "") || null, mobile_example: d.mobile_example.trim() || null,
    mobile_lengths: lengths.length ? lengths : null, mobile_starts: listOf(d.mobile_starts), ordinary_salary: d.ordinary_salary === "" ? null : Number(d.ordinary_salary) };
};
/** What is wrong with them, in a sentence. The database checks the same again. */
export function problem(r: Rules): string | null {
  if (!r.name) return "Give the country a name.";
  if (!r.id_name) return "Say what the identity card is called there.";
  if (!/^[A-Za-z]+\/[A-Za-z_/+-]+$/.test(r.timezone)) return "The time zone is like Africa/Nairobi.";
  if (r.mobile_lengths?.some((n) => !Number.isInteger(n) || n < 4 || n > 14)) return "A mobile number has 4 to 14 digits.";
  if (r.mobile_starts.some((s) => !/^\d{1,6}$/.test(s))) return "Write the first digits of mobile numbers, such as 7, 1.";
  if (r.mobile_example && !/^[0-9X ]+$/.test(r.mobile_example)) return "Write the example number with digits, X and spaces, like 7XX XXX XXX.";
  const shown = r.mobile_example?.replace(/ /g, "");
  if (shown && r.mobile_lengths && !r.mobile_lengths.includes(shown.length)) return `The example has ${shown.length} digits, but a mobile number there has ${r.mobile_lengths.join(" or ")}.`;
  if (shown && r.mobile_starts.length && !r.mobile_starts.some((s) => [...s].every((x, i) => shown[i] === x || shown[i] === "X"))) return `The example must start with ${r.mobile_starts.join(" or ")}.`;
  if (r.ordinary_salary !== null && !(r.ordinary_salary >= 1)) return "The ordinary salary is an amount each month.";
  return null;
}

const ZONES = Intl.supportedValuesOf("timeZone");
function Fields({ d, set, currency, id }: { d: Draft; set: (p: Partial<Draft>) => void; currency: string; id: string }) {
  const field = (k: keyof Draft, label: string, hint?: string, more: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <div className="fld"><label htmlFor={`${id}-${k}`}>{label}</label>
      <input id={`${id}-${k}`} type="text" value={d[k]} onChange={(e) => set({ [k]: e.target.value })} {...more} />
      {hint && <span className="hint">{hint}</span>}</div>);
  return <>
    <div className="two">
      {field("name", "Name borrowers see", undefined, { maxLength: 60 })}
      {field("timezone", "Time zone", "Decides what “today” is there.", { list: `${id}-zones` })}
      <datalist id={`${id}-zones`}>{ZONES.map((z) => <option key={z} value={z} />)}</datalist>
    </div>
    <div className="two">
      {field("dial_code", "Dial code", "Without the +.", { inputMode: "numeric", maxLength: 5 })}
      {field("mobile_lengths", "Digits of a mobile number", "Without the dial code or a leading 0. Several: 8, 9.", { inputMode: "numeric" })}
      {field("mobile_starts", "Mobile numbers start with (optional)", "Such as 7, 1. Empty accepts any number, landlines too.", { inputMode: "numeric" })}
      {field("mobile_example", "Example shown", "Its spaces decide how a number is written.", { placeholder: "7XX XXX XXX", maxLength: 20 })}
    </div>
    <div className="two">
      {field("id_name", "What the identity card is called", undefined, { maxLength: 40 })}
      {field("ordinary_salary", `Ordinary monthly salary (${currency || "its currency"})`, "What a full-time employee usually earns, from official statistics. Scores compare incomes with it.", { type: "number", min: 1, step: "any" })}
    </div>
  </>;
}

/** Runs a change, and says why when it is refused. */
function useSend(onDone: (s: State) => void) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const send = async (f: () => Promise<State>) => {
    setBusy(true); setError("");
    try { onDone(await f()); } catch (e) { setError((e as Error).message); setBusy(false); }
  };
  return { busy, error, send };
}

export function EditCountry({ c, onCancel, onDone }: { c: Country; onCancel: () => void; onDone: (s: State) => void }) {
  const [d, setD] = useState<Draft>(() => toDraft(c.rules));
  const [status, setStatus] = useState<Status>(c.status);
  const [reason, setReason] = useState("");
  const { busy, error, send } = useSend(onDone);
  const rules = toRules(d), wrong = problem(rules), direct = status === "draft";
  const changed = status !== c.status || JSON.stringify(rules) !== JSON.stringify(toRules(toDraft(c.rules)));
  const ok = changed && !wrong && reason.trim().length >= MIN_REASON;
  const id = `m-${c.country}`;
  return (
    <form className="form" onSubmit={(e: FormEvent) => { e.preventDefault(); if (ok) void send(() => (direct ? save(c, rules, reason.trim()) : request(c, rules, status, reason.trim()))); }}>
      <Fields id={id} d={d} set={(p) => setD((x) => ({ ...x, ...p }))} currency={c.currency} />
      <div className="fld"><label htmlFor={`${id}-status`}>Status</label>
        <select id={`${id}-status`} value={status} onChange={(e) => setStatus(e.target.value as Status)}>
          {(c.opened_at ? ["live", "paused"] as const : ["draft", "live"] as const).map((s) => <option key={s} value={s}>{STATUS[s]}</option>)}
        </select>
        <span className="hint">{c.missing.length ? `Can't open yet. Missing: ${c.missing.join(", ")}.` : "Paused: nobody new signs up and no new requests are sent."} The currency is {c.currency} and can't change.</span></div>
      <div className="fld"><label htmlFor={`${id}-reason`}>Reason</label>
        <textarea id={`${id}-reason`} rows={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} /></div>
      {(wrong ?? error) && <p className="fatal" role="alert">{wrong ?? error}</p>}
      <div className="actions">
        <button type="button" className="ghost" disabled={busy} onClick={onCancel}>Cancel</button>
        <button type="submit" className="primary" disabled={!ok || busy}>{busy ? "Saving…" : direct ? "Save" : "Ask for approval"}</button>
      </div>
    </form>
  );
}

const EMPTY: Draft = { name: "", timezone: "", id_name: "national ID card", dial_code: "", mobile_lengths: "", mobile_starts: "", mobile_example: "", ordinary_salary: "" };
function AddCountry({ state, onDone }: { state: State; onDone: (s: State) => void }) {
  const [code, setCode] = useState("");
  const [currency, setCurrency] = useState("");
  const [d, setD] = useState<Draft>(EMPTY);
  const [like, setLike] = useState(state.countries[0]?.country ?? "MU");
  const [reason, setReason] = useState("");
  const { busy, error, send } = useSend(onDone);
  const have = new Set(state.countries.map((c) => c.country));
  const choose = (c: string) => {
    const w = WORLD[c]; setCode(c); if (!w) return;
    setCurrency(w[0]);
    setD((x) => ({ ...EMPTY, id_name: x.id_name, name: COUNTRY_NAMES.find(([k]) => k === c)?.[1] ?? c, timezone: w[1], dial_code: w[2], mobile_lengths: w[3].join(", "), mobile_example: w[4] }));
  };
  const rules = toRules(d), from = state.countries.find((c) => c.country === like);
  const wrong = !code ? null : !/^[A-Z]{3}$/.test(currency) ? "The currency is three letters, such as KES." : problem(rules);
  const ok = !!code && !wrong && rules.ordinary_salary !== null && reason.trim().length >= MIN_REASON;
  return (
    <section className="panel"><form className="form" onSubmit={(e) => { e.preventDefault(); if (ok) void send(() => add(code, currency, rules, like, reason.trim())); }}>
      <div className="two">
        <div className="fld"><label htmlFor="m-code">Country</label>
          <select id="m-code" value={code} onChange={(e) => choose(e.target.value)}>
            <option value="">Choose a country…</option>
            {COUNTRY_NAMES.filter(([c]) => !have.has(c)).map(([c, n]) => <option key={c} value={c}>{n}</option>)}
          </select></div>
        {code && <div className="fld"><label htmlFor="m-currency">Currency</label>
          <input id="m-currency" type="text" maxLength={3} value={currency} onChange={(e) => setCurrency(e.target.value.toUpperCase())} />
          <span className="hint">It can't change after this step: clients' figures and product limits are in it.</span></div>}
      </div>
      {code && <>
        <p className="hint">Filled from public lists. Check every line with somebody who knows the country.</p>
        <Fields id="m-new" d={d} set={(p) => setD((x) => ({ ...x, ...p }))} currency={currency} />
        <div className="fld"><label htmlFor="m-like">Start from the products of</label>
          <select id="m-like" value={like} onChange={(e) => setLike(e.target.value)}>{state.countries.map((c) => <option key={c.country} value={c.country}>{c.rules.name}</option>)}</select>
          <span className="hint">They are copied switched off, without their info pages, and with limits in proportion to the two ordinary salaries
            {from?.rules.ordinary_salary && rules.ordinary_salary ? ` (${money(from.rules.ordinary_salary, from.currency)} becomes ${money(rules.ordinary_salary, currency)})` : ""}.</span></div>
        <div className="fld"><label htmlFor="m-reason">Reason</label>
          <textarea id="m-reason" rows={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} /></div>
      </>}
      {(wrong ?? error) && <p className="fatal" role="alert">{wrong ?? error}</p>}
      <div className="actions">
        <a className="ghost" href="#markets">Cancel</a>
        <button type="submit" className="primary" disabled={!ok || busy}>{busy ? "Adding…" : "Add the country"}</button>
      </div>
    </form></section>
  );
}
