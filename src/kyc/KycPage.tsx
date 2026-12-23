import { useState } from "react";
import { CHECKS, FIELD_RULES, RULES, MIN_REASON, isFieldRule, type Rule } from "../../api/_lib/checks";
import History, { type Entry } from "../shared/History";
import { useLoad } from "../shared/useLoad";
import List from "../ui/List";
import Page, { Pending, WaitingNote, useTab } from "../ui/Page";
import { load, change, type State } from "./api";

const listOf = (names: string[]) => names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)!.toLowerCase()}`;
const nameOf = (key: string) => RULES.find((c) => c.key === key)?.name ?? key;

/** KYC settings: which identity checks run, and what a borrower must fill in. Turning one off needs a second admin. */
export default function KycPage() {
  const tab = useTab("kyc");
  const { data: state, setData, error, reload } = useLoad(load);
  if (!state) return <Pending id="kyc" error={error} retry={reload} />;
  if (!state.settings) return <Pending id="kyc" error="No KYC settings found in the admin database." />;
  const off = CHECKS.filter((c) => state.settings![c.key] === false);
  const criticalOff = off.filter((c) => c.critical);
  return (
    <Page id="kyc" tab={tab}>
      {tab === "checks" && <>
        <p className={`status ${criticalOff.length ? "danger" : off.length ? "warn" : "ok"}`} aria-live="polite">
          {criticalOff.length
            ? <><strong>Identity is not fully verified.</strong> {listOf(criticalOff.map((c) => c.name))} {criticalOff.length === 1 ? "is" : "are"} off, so new borrowers can pass KYC without proving they are a real, unique person holding the ID.</>
            : off.length ? <><strong>{off.length} check{off.length > 1 ? "s are" : " is"} off.</strong> Identity checks are all on.</> : <strong>All {CHECKS.length} checks are on.</strong>}
        </p>
        <Rules key="checks" id="kyc-checks" rules={CHECKS} state={state} onState={setData} />
      </>}
      {tab === "fields" && <>
        <p className="muted" style={{ marginBottom: 16 }}>The ID document, its number, date of birth and the selfie are always required. Making a field optional needs a second admin, like switching a check off.</p>
        <Rules key="fields" id="kyc-fields" rules={FIELD_RULES} state={state} onState={setData} />
      </>}
      {tab === "history" && <History id="kyc-history" items={kycHistory(state)} />}
    </Page>
  );
}

function Rules({ id, rules, state, onState }: { id: string; rules: readonly Rule[]; state: State; onState: (s: State) => void }) {
  const isOn = (c: Rule) => state.settings![c.key] !== false;
  const word = (c: Rule) => (isFieldRule(c.key) ? (isOn(c) ? "Required" : "Optional") : isOn(c) ? "On" : "Off");
  const waiting = (c: Rule) => state.requests.find((r) => r.check_key === c.key && r.status === "pending");
  const field = isFieldRule(rules[0]!.key);
  return (
    <List id={id} label={field ? "Required fields" : "Checks"} items={rules} rowKey={(c) => c.key} empty="None."
      search={(c) => `${c.name} ${c.confirms}`} searchHint={field ? "Search fields" : "Search checks"}
      filters={[
        { key: "state", label: "State", options: field ? [{ value: "Required", label: "Required" }, { value: "Optional", label: "Optional" }] : [{ value: "On", label: "On" }, { value: "Off", label: "Off" }], test: (c, v) => word(c) === v },
        ...(field ? [] : [{ key: "kind", label: "Kind", options: [{ value: "id", label: "Identity" }, { value: "other", label: "Other" }], test: (c: Rule, v: string) => !!c.critical === (v === "id") }]),
      ]}
      tone={(c) => (field || isOn(c) ? undefined : c.critical ? "danger" : "warn")}
      columns={[
        { key: "name", label: field ? "Field" : "Check", sort: (c) => c.name, cell: (c) => <><strong>{c.name}</strong>{c.critical && <span className="tag">Identity</span>}</> },
        { key: "confirms", label: field ? "What for" : "Confirms", cell: (c) => c.confirms },
        { key: "state", label: "State", sort: word, cell: (c) => <span className="pills"><span className={`pill ${isOn(c) ? "ok" : field ? "" : c.critical ? "danger" : "warn"}`}>{word(c)}</span>{waiting(c) && <span className="pill warn">Change waiting</span>}</span> },
      ]}
      expand={(c, close) => { const w = waiting(c); const on = isOn(c);
        return w ? <WaitingNote id={w.id}>{w.mine ? "You" : w.maker} asked to {isFieldRule(c.key) ? "make this optional" : "turn this off"}. Nothing changes until a second admin approves.</WaitingNote>
          : !state.can.change ? <p className="hint">You can see this but not change it.</p>
          : <Confirm check={c} value={!on} onCancel={close} onSave={async (reason) => { onState(await change(c.key, !on, reason, state.versions[c.key] ?? 1)); close(); }} />; }} />
  );
}

function kycHistory(state: State): Entry[] {
  return [
    ...state.requests.filter((r) => r.status !== "pending").map((r) => ({ id: r.id, title: `${isFieldRule(r.check_key) ? "Make optional" : "Turn off"}: ${nameOf(r.check_key)}`, outcome: r.status,
      by: r.checker, asked: r.maker, when: r.decided_at ?? r.created_at, reason: r.reason, note: r.decision_note })),
    ...state.history.map((h) => ({ id: `c${h.id}`, title: `${nameOf(h.check_key)}: ${isFieldRule(h.check_key) ? (h.new_value ? "required" : "optional") : h.new_value ? "on" : "off"}`, outcome: "changed",
      by: h.actor, asked: h.requested_by, when: h.changed_at, reason: h.reason })),
  ];
}

function Confirm({ check, value, onCancel, onSave }: {
  check: Rule; value: boolean; onCancel: () => void; onSave: (reason: string) => Promise<void>;
}) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const ok = reason.trim().length >= MIN_REASON;
  const field = isFieldRule(check.key);
  const verb = field ? (value ? "Make required:" : "Ask to make optional:") : value ? "Turn on" : "Ask to turn off";
  return (
    <form className={`confirm ${!value && check.critical ? "grave" : ""}`}
      onSubmit={async (e) => { e.preventDefault(); if (!ok) return; setBusy(true); setErr("");
        try { await onSave(reason.trim()); } catch (x) { setErr((x as Error).message); setBusy(false); } }}>
      {!value && <p className="consequence">{field
        ? <>A second admin must approve this. Once they do, borrowers can skip it: {check.confirms.charAt(0).toLowerCase() + check.confirms.slice(1, -1)} only if they choose to.</>
        : <>A second admin must approve this. Once they do, new verifications will no longer confirm that {check.confirms.charAt(0).toLowerCase() + check.confirms.slice(1, -1)}.</>}</p>}
      <label htmlFor={`r-${check.key}`}>Why are you making this change?</label>
      <textarea id={`r-${check.key}`} rows={2} value={reason} maxLength={500}
        onChange={(e) => setReason(e.target.value)} placeholder={value ? "e.g. Face matching service restored after outage" : "e.g. Face matching service down, ticket #123"} />
      <p className="hint">{ok ? "This reason is saved in the change history with your name." : `At least ${MIN_REASON} characters.`}</p>
      {err && <p className="err" role="alert">{err}</p>}
      <div className="actions">
        <button type="button" className="ghost" onClick={onCancel} disabled={busy}>Cancel</button>
        <button type="submit" className={value ? "primary" : "primary destructive"} disabled={!ok || busy}>
          {busy ? "Saving…" : `${verb} ${check.name.toLowerCase()}`}
        </button>
      </div>
    </form>
  );
}
