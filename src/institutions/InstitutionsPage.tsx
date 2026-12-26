import { useEffect, useState } from "react";
import { load, loadControls, ask, type View, type Institution, type Module, type Control } from "./api";
import { bankHost, slugOk, suggestSlug } from "../shared/slug";
import ChangeTable from "../shared/ChangeTable";
import History from "../shared/History";
import { useLoad } from "../shared/useLoad";
import List, { optionsFrom } from "../ui/List";
import Page, { Facts, Pending, Tabs, WaitingNote, useTab } from "../ui/Page";
import { useParts } from "../ui/route";
import { day, describe } from "./describe";
import Products from "./Products";

const words = (s: string) => { const t = s.replace(/_/g, " "); return t.charAt(0).toUpperCase() + t.slice(1); };
/** The modules a bank has now: those in every package, and those granted to it. */
export const moduleCount = (i: Institution, catalog: Module[]) => catalog.filter((m) => m.in_every_package
  || i.entitlements.some((e) => e.module_code === m.module_code && (e.status === "active" || e.status === "trial"))).length;
const stage = (i: Institution) => (i.onboarding_stage === "suspended" ? "danger" : i.approved ? "ok" : "warn");
const BANK_TABS = [{ key: "overview", label: "Overview" }, { key: "products", label: "Products" }, { key: "modules", label: "Modules" }, { key: "controls", label: "Four-eyes controls" }];

/** Banks: the list, one page per bank, the switch for anonymous bids, and what was decided. */
export default function InstitutionsPage() {
  const { data: view, error, reload } = useLoad(load);
  const tab = useTab("institutions");
  const parts = useParts();
  const bank = parts[0] === "institutions" ? view?.institutions.find((i) => i.institution_id === parts[1]) : undefined;
  if (!view) return <Pending id="institutions" error={error} retry={reload} />;
  const pending = view.requests.filter((r) => r.status === "pending");
  if (bank) return <Bank key={bank.institution_id} inst={bank} view={view} tab={BANK_TABS.find((t) => t.key === parts[2])?.key ?? "overview"} onDone={reload} />;

  const waits = (id: string) => pending.some((r) => r.target_key === id || r.target_key.startsWith(`${id}:`) || r.args.institution_id === id);
  return (
    <Page id="institutions" tab={tab}>
      {tab === "list" && <List id="banks" label="Banks" items={view.institutions} rowKey={(i) => i.institution_id} href={(i) => `#institutions/${i.institution_id}`}
        empty="No banks yet. A bank appears here once its application is approved and it has been created." initialSort={{ key: "name", dir: "asc" }}
        search={(i) => [i.name, i.legal_name, i.country, i.primary_contact_email, i.primary_contact_name].join(" ")} searchHint="Search by name, country or contact"
        filters={[
          { key: "stage", label: "Stage", options: optionsFrom(view.institutions, (i) => i.onboarding_stage, words), test: (i, v) => i.onboarding_stage === v },
          { key: "type", label: "Type", options: optionsFrom(view.institutions, (i) => i.institution_type, words), test: (i, v) => i.institution_type === v },
        ]}
        columns={[
          { key: "name", label: "Bank", sort: (i) => i.name, cell: (i) => <><strong>{i.name}</strong><span className="sub">{words(i.institution_type)}, {i.country}</span></> },
          { key: "stage", label: "Stage", sort: (i) => i.onboarding_stage, cell: (i) => <span className="pills"><span className={`pill ${stage(i)}`}>{words(i.onboarding_stage)}</span>{waits(i.institution_id) && <span className="pill warn">Change waiting</span>}</span> },
          { key: "users", label: "Users", num: true, sort: (i) => i.active_members, cell: (i) => i.active_members },
          { key: "products", label: "Products", num: true, sort: (i) => i.products_on, cell: (i) => i.products_on ?? "—" },
          { key: "modules", label: "Modules", num: true, sort: (i) => moduleCount(i, view.catalog), cell: (i) => moduleCount(i, view.catalog) },
          { key: "bids", label: "Bids", sort: (i) => i.bid_disclosure, cell: (i) => (i.bid_disclosure === "anonymous" && view.anonymous_bids !== false ? "Anonymously" : "With its name") },
        ]} />}
      {tab === "anonymity" && (typeof view.anonymous_bids === "boolean"
        ? <AnonymousBids on={view.anonymous_bids} waiting={pending.some((r) => r.op === "institution.set_anonymous_bids")} onDone={reload} />
        : <p className="empty-box">The portal does not report this switch.</p>)}
      {tab === "history" && <History id="banks-history" items={view.requests.filter((r) => r.status !== "pending").map((r) => ({
        id: r.id, title: describe(r), outcome: r.status, by: r.checker_email, asked: r.maker_email, when: r.decided_at, reason: r.reason, note: r.decision_note, body: <ChangeTable r={r} decided /> }))} />}
    </Page>
  );
}

function Bank({ inst, view, tab, onDone }: { inst: Institution; view: View; tab: string; onDone: () => void }) {
  const pending = view.requests.filter((r) => r.status === "pending");
  const about = (id: string, key: string, args: Record<string, unknown>) => key === id || key.startsWith(`${id}:`) || args.institution_id === id;
  const mine = pending.filter((r) => about(inst.institution_id, r.target_key, r.args));
  // A pending lock or product change holds up only its own tab, not the bank.
  const busy = mine.some((r) => !r.op.startsWith("four_eyes.") && r.op !== "institution.set_products");
  const locks = new Set(mine.filter((r) => r.op.startsWith("four_eyes.")).map((r) => String(r.args.category)));
  const base = `#institutions/${inst.institution_id}`;
  return (
    <Page id="institutions" title={inst.name} about={`${words(inst.institution_type)}, ${inst.country}`} back={{ href: "#institutions", label: "Banks" }}
      actions={<span className={`pill ${stage(inst)}`}>{words(inst.onboarding_stage)}</span>}>
      <Tabs label={`${inst.name} sections`} current={tab} tabs={BANK_TABS.map((t) => ({ ...t, href: `${base}/${t.key}` }))} />
      {mine.length > 0 && <div className="section" style={{ margin: "0 0 20px" }}><WaitingNote id={mine[0]!.id}>{mine.length === 1 ? `Waiting for a second admin: ${describe(mine[0]!)}.` : `${mine.length} changes to this bank are waiting for a second admin.`}</WaitingNote></div>}
      {tab === "overview" && <Overview inst={inst} catalog={view.catalog} busy={busy} onDone={onDone} />}
      {tab === "products" && <Products inst={inst} waiting={mine.some((r) => r.op === "institution.set_products")} onDone={onDone} />}
      {tab === "modules" && <Modules inst={inst} catalog={view.catalog} busy={busy} onDone={onDone} />}
      {tab === "controls" && <Controls inst={inst} waiting={locks} onDone={onDone} />}
    </Page>
  );
}

type Form = "approve" | "suspend" | "module" | "admin" | "disclosure" | "days" | "realm";

function Overview({ inst, catalog, busy, onDone }: { inst: Institution; catalog: Module[]; busy: boolean; onDone: () => void }) {
  const [form, setForm] = useState<Form | null>(null);
  const anonymous = inst.bid_disclosure === "anonymous";
  const admins = inst.active_admins ?? inst.active_members;
  return (
    <div className="stack">
      {inst.suspension_reason && <p className="status danger">Suspended: “{inst.suspension_reason}”</p>}
      <Facts rows={[
        ["Legal name", inst.legal_name], ["Contact", inst.primary_contact_email ? <>{inst.primary_contact_name}<span className="sub">{inst.primary_contact_email}</span></> : null],
        ["Users", `${inst.active_members} active`], ["Joined", day(inst.created_at)], ["Approved", inst.approved_at ? day(inst.approved_at) : "Not yet"],
        ["Sign-in", inst.keycloak_realm ? <>Its own rules<span className="sub">{bankHost(String(inst.portal_slug))}</span></> : "Ficium's shared sign-in"],
        ["Bids", anonymous ? <>Anonymously<span className="sub">Borrowers see “Anonymous institution” until they accept; the bank sees anonymous borrowers.</span></>
          : <>With its name<span className="sub">A borrower who agreed is named to the bank once it bids.</span></>],
        ["Answers a client in", inst.answer_days ? <>{inst.answer_days} working days<span className="sub">After a client accepts. The client sees the date.</span></> : null],
      ]} />
      {form ? <Ask kind={form} inst={inst} catalog={catalog} onCancel={() => setForm(null)} onDone={() => { setForm(null); onDone(); }} />
        : !busy && <section className="section"><h2>Ask for a change</h2><div className="actions left">
            {!inst.approved && <button className="primary" onClick={() => setForm("approve")}>Ask to approve</button>}
            <button className="ghost" onClick={() => setForm("disclosure")}>{anonymous ? "Ask to bid with its name" : "Ask to bid anonymously"}</button>
            {inst.answer_days !== undefined && <button className="ghost" onClick={() => setForm("days")}>Change its days to answer</button>}
            {!inst.keycloak_realm && <button className="ghost" onClick={() => setForm("realm")}>Move to its own sign-in</button>}
            {admins < 2 && <button className="ghost" onClick={() => setForm("admin")}>{admins === 0 ? "Invite a first admin" : "Invite a second admin"}</button>}
            {inst.onboarding_stage !== "suspended" && <button className="ghost destructive-ghost" onClick={() => setForm("suspend")}>Ask to suspend</button>}
          </div></section>}
    </div>
  );
}

export function Modules({ inst, catalog, busy, onDone }: { inst: Institution; catalog: Module[]; busy: boolean; onDone: () => void }) {
  const [code, setCode] = useState<string | null>(null);
  const of = (m: Module) => (m.in_every_package ? undefined : inst.entitlements.find((x) => x.module_code === m.module_code));
  return (
    <div className="stack">
      {code && <Ask key={code} kind="module" module={code} inst={inst} catalog={catalog} onCancel={() => setCode(null)} onDone={() => { setCode(null); onDone(); }} />}
      <List id="bank-modules" label="Modules" items={catalog} rowKey={(m) => m.module_code} empty="No modules in the catalogue."
        search={(m) => `${m.name} ${m.module_code} ${m.description ?? ""}`} searchHint="Search modules"
        filters={[{ key: "state", label: "State", options: [{ value: "on", label: "Granted" }, { value: "off", label: "Not granted" }], test: (m, v) => (!!m.in_every_package || !!of(m)) === (v === "on") }]}
        columns={[
          { key: "name", label: "Module", sort: (m) => m.name, cell: (m) => <><strong>{m.name}</strong><span className="sub">{m.description ?? m.module_code}</span></> },
          { key: "status", label: "Status", sort: (m) => (m.in_every_package ? "" : of(m)?.status), cell: (m) => { const e = of(m); return m.in_every_package ? <span className="pill ok">In every package</span> : <span className={`pill ${e?.status === "active" ? "ok" : e?.status === "trial" ? "warn" : ""}`}>{e ? words(e.status) : "Not granted"}</span>; } },
          { key: "plan", label: "Plan", sort: (m) => of(m)?.plan_tier, cell: (m) => { const e = of(m); return e ? words(e.plan_tier) : "—"; } },
          { key: "until", label: "Until", sort: (m) => of(m)?.valid_to, cell: (m) => { const e = of(m); return e?.valid_to ? day(e.valid_to) : e || m.in_every_package ? "No end date" : "—"; } },
        ]}
        rowActions={busy ? undefined : (m) => !m.in_every_package && <button type="button" className="ghost" onClick={() => setCode(m.module_code)}>Change</button>} />
    </div>
  );
}

/** One switch for every bank (portal-api db/113). Off: new bids carry the bank's name, whatever its own mode is. */
function AnonymousBids({ on, waiting, onDone }: { on: boolean; waiting: boolean; onDone: () => void }) {
  const [asking, setAsking] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  return (
    <div className="stack">
      <div className="panel">
        <h2>Anonymous bids are {on ? "on" : "off"}</h2>
        <p>{on ? "Each bank bids the way it is set on its own page: with its name or anonymously."
          : "Every bank bids with its name. The choice made for each bank is kept and comes back when this is on."}</p>
        {waiting ? <WaitingNote /> : !asking && <div className="actions left"><button type="button" className="ghost" onClick={() => setAsking(true)}>{on ? "Ask to switch off" : "Ask to switch on"}</button></div>}
      </div>
      {asking && (
        <form className="confirm" onSubmit={async (e) => {
          e.preventDefault(); setBusy(true); setErr("");
          try {
            await ask({ op: "institution.set_anonymous_bids", allowed: !on, reason: reason.trim() });
            setAsking(false); setReason(""); onDone();
          } catch (x) { setErr((x as Error).message); }
          setBusy(false);
        }}>
          <p className="consequence">{on ? "Once approved, clients see the name of every bank on new bids." : "Once approved, banks set to anonymous show \"Anonymous institution\" on new bids."} Bids already placed don't change.</p>
          <label htmlFor="anon-reason">Why?</label>
          <textarea id="anon-reason" rows={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
          {err && <p className="err" role="alert">{err}</p>}
          <div className="actions">
            <button type="button" className="ghost" disabled={busy} onClick={() => setAsking(false)}>Cancel</button>
            <button type="submit" className="primary" disabled={busy || reason.trim().length < 10}>{busy ? "Sending…" : "Send for approval"}</button>
          </div>
        </form>
      )}
    </div>
  );
}

function Ask({ kind, module, inst, catalog, onCancel, onDone }: { kind: Form; module?: string; inst: Institution; catalog: Module[]; onCancel: () => void; onDone: () => void }) {
  const [slug, setSlug] = useState(suggestSlug(inst.name));
  const [reason, setReason] = useState("");
  const [code, setCode] = useState(module ?? catalog[0]?.module_code ?? "");
  const now = inst.entitlements.find((e) => e.module_code === module);
  const [status, setStatus] = useState(now?.status ?? "active");
  const [tier, setTier] = useState(now?.plan_tier ?? "standard");
  const [until, setUntil] = useState("");
  const [email, setEmail] = useState("");
  const [fullName, setFullName] = useState("");
  const [days, setDays] = useState(String(inst.answer_days ?? ""));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const op = kind === "approve" ? "institution.approve" : kind === "suspend" ? "institution.suspend"
    : kind === "admin" ? "institution.invite_admin" : kind === "disclosure" ? "institution.set_bid_disclosure"
    : kind === "days" ? "institution.set_answer_days"
    : kind === "realm" ? "institution.move_to_own_realm" : "entitlement.set";
  const nextMode = inst.bid_disclosure === "anonymous" ? "named" : "anonymous";
  return (
    <form className={`confirm ${kind === "suspend" ? "grave" : ""}`} onSubmit={async (e) => {
      e.preventDefault(); setBusy(true); setErr("");
      try {
        await ask({ op, institution_id: inst.institution_id, institution_name: inst.name, reason: reason.trim(),
          ...(kind === "module" && { module_code: code, status, plan_tier: tier, valid_to: until ? `${until}T23:59:59Z` : undefined }),
          ...(kind === "admin" && { email: email.trim(), full_name: fullName.trim() }),
          ...(kind === "disclosure" && { bid_disclosure: nextMode }),
          ...(kind === "days" && { answer_days: Number(days) }),
          ...(kind === "realm" && { portal_slug: slug }) });
        onDone();
      } catch (x) { setErr((x as Error).message); setBusy(false); }
    }}>
      {kind === "suspend" && <p className="consequence">Once approved, {inst.name} can no longer use the portal or bid.</p>}
      {kind === "disclosure" && <p className="consequence">{nextMode === "anonymous"
        ? `Once approved, ${inst.name}'s new bids show borrowers "Anonymous institution" (no name or logo) until the borrower accepts, and ${inst.name} sees only anonymous borrowers.`
        : `Once approved, ${inst.name}'s new bids show its name, and borrowers who agreed are named to ${inst.name} once it bids.`} Bids already placed keep their mode.</p>}
      {kind === "days" && <>
        <p className="consequence">Once approved, {inst.name} has this long to say yes or no each time a client accepts its offer. After that the client is told, and can take another offer. Dates clients already have stay the same.</p>
        <label htmlFor="d-days">Working days (1 to 30)</label>
        <input id="d-days" type="number" min={1} max={30} step={1} required value={days} onChange={(e) => setDays(e.target.value)} />
      </>}
      {kind === "admin" && <>
        <p className="consequence">Once approved, this person becomes an administrator of {inst.name} and is emailed a link to set a password; administrators then invite their own team.</p>
        <label htmlFor="a-email">Their work email</label>
        <input id="a-email" type="email" maxLength={254} value={email} onChange={(e) => setEmail(e.target.value)} />
        <label htmlFor="a-name">Their full name</label>
        <input id="a-name" maxLength={200} value={fullName} onChange={(e) => setFullName(e.target.value)} />
      </>}
      {kind === "realm" && <>
        <p className="consequence">Once approved, {inst.name} gets its own sign-in at <b>{slug ? bankHost(slug) : "…"}</b>, where its administrators set their own password, second-factor and timeout rules. Each of its {inst.active_members} active users is emailed to set a new password and second factor; their current sign-in stops working.</p>
        <label htmlFor="r-slug">Sign-in address</label>
        <input id="r-slug" maxLength={30} value={slug} onChange={(e) => setSlug(e.target.value.trim().toLowerCase())} />
        {slug && !slugOk(slug) && <p className="err">3-30 lowercase letters, digits or single hyphens, starting with a letter.</p>}
      </>}
      {kind === "module" && <>
        <label htmlFor="m-code">Module</label>
        <select id="m-code" value={code} onChange={(e) => setCode(e.target.value)}>{catalog.filter((m) => !m.in_every_package).map((m) => <option key={m.module_code} value={m.module_code}>{m.name}</option>)}</select>
        <label htmlFor="m-status">Status</label>
        <select id="m-status" value={status} onChange={(e) => setStatus(e.target.value)}>{["active", "trial", "suspended", "expired"].map((s) => <option key={s}>{s}</option>)}</select>
        <label htmlFor="m-tier">Plan</label>
        <select id="m-tier" value={tier} onChange={(e) => setTier(e.target.value)}>{["trial", "standard", "professional", "enterprise"].map((s) => <option key={s}>{s}</option>)}</select>
        <label htmlFor="m-until">Until (optional)</label>
        <input id="m-until" type="date" value={until} min={new Date(Date.now() + 86_400_000).toISOString().slice(0, 10)} onChange={(e) => setUntil(e.target.value)} />
      </>}
      <label htmlFor="a-reason">Why?</label>
      <textarea id="a-reason" rows={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
      <p className="hint">A second admin must approve this before it takes effect.</p>
      {err && <p className="err" role="alert">{err}</p>}
      <div className="actions">
        <button type="button" className="ghost" disabled={busy} onClick={onCancel}>Cancel</button>
        <button type="submit" className="primary" disabled={busy || reason.trim().length < 10 || (kind === "admin" && (!email.includes("@") || fullName.trim().length < 2)) || (kind === "realm" && !slugOk(slug))}>{busy ? "Sending…" : "Send for approval"}</button>
      </div>
    </form>
  );
}

/**
 * A bank's four-eyes controls (portal-api db/109). The bank switches its own controls in
 * its portal (Setup, Controls); here Ficium can lock one ON for this bank, so the bank
 * cannot switch it off, or lift that lock. Platform locks apply to every bank and can't
 * be changed here. Each lock or unlock is four-eyes, like every change on this page.
 */
function Controls({ inst, waiting, onDone }: { inst: Institution; waiting: Set<string>; onDone: () => void }) {
  const [items, setItems] = useState<Control[] | null>(null);
  const [err, setErr] = useState("");
  const [form, setForm] = useState<{ c: Control; lock: boolean } | null>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const reload = () => loadControls(inst.institution_id).then((x) => { setItems(x); setErr(""); }).catch((e) => setErr(e.message));
  useEffect(() => { reload(); }, [inst.institution_id]);

  const off = (items ?? []).filter((c) => !c.enabled).length;
  return (
    <div className="stack">
      <p className="muted">{inst.name} switches these in its portal (Setup, Controls). Lock one on to hold this bank to it.
        {items && ` ${items.length - off} of ${items.length} are on.`}</p>
      {err && <p className="err" role="alert">{err}</p>}
      {!items && !err && <p className="muted">Loading controls…</p>}
      {form && (
        <form className="confirm" onSubmit={async (e) => {
          e.preventDefault(); setBusy(true); setErr("");
          try {
            await ask({ op: form.lock ? "four_eyes.lock" : "four_eyes.unlock", institution_id: inst.institution_id,
              institution_name: inst.name, category: form.c.category, reason: reason.trim() });
            setForm(null); setBusy(false); onDone(); reload();
          } catch (x) { setErr((x as Error).message); setBusy(false); }
        }}>
          <p className="consequence">{form.lock
            ? `Once approved, “${form.c.label}” is on for ${inst.name} and its admins can't switch it off. Any request they made to switch it off is withdrawn.`
            : `Once approved, ${inst.name} can again choose for “${form.c.label}”. It stays on until its admins ask to switch it off, which their own second admin must approve.`}</p>
          <label htmlFor="l-reason">Why? (the bank sees this)</label>
          <textarea id="l-reason" rows={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
          <p className="hint">A second admin must approve this before it takes effect.</p>
          <div className="actions">
            <button type="button" className="ghost" disabled={busy} onClick={() => setForm(null)}>Cancel</button>
            <button type="submit" className="primary" disabled={busy || reason.trim().length < 10}>{busy ? "Sending…" : "Send for approval"}</button>
          </div>
        </form>
      )}
      {items && <List id="bank-controls" label="Four-eyes controls" items={items} rowKey={(c) => c.category} pageSize={50} empty="No controls."
        search={(c) => `${c.label} ${c.category} ${c.screen}`} searchHint="Search controls"
        filters={[
          { key: "screen", label: "Screen", options: optionsFrom(items, (c) => c.screen), test: (c, v) => c.screen === v },
          { key: "state", label: "State", options: [{ value: "on", label: "On" }, { value: "off", label: "Off" }, { value: "locked", label: "Locked" }],
            test: (c, v) => (v === "locked" ? c.platform_locked || c.ficium_locked : v === "on" ? c.enabled : !c.enabled) },
        ]}
        columns={[
          { key: "label", label: "Control", sort: (c) => c.label, cell: (c) => <><strong>{c.label}</strong><span className="sub">{c.category}</span></> },
          { key: "screen", label: "Screen", sort: (c) => c.screen, cell: (c) => c.screen },
          { key: "state", label: "State", sort: (c) => (c.enabled ? 1 : 0), cell: (c) => <><span className={`pill ${c.enabled ? "ok" : ""}`}>{c.enabled ? "On" : "Off"}</span>
            <span className="sub">{c.platform_locked ? "Locked for every bank" : c.ficium_locked ? `Locked on by Ficium: “${c.ficium_reason ?? ""}”` : "The bank's choice"}</span></> },
        ]}
        rowActions={(c) => c.platform_locked ? null : waiting.has(c.category) ? <a href="#approvals">Waiting for approval</a>
          : <button type="button" className="ghost" onClick={() => { setForm({ c, lock: !c.ficium_locked }); setReason(""); }}>{c.ficium_locked ? "Ask to unlock" : "Ask to lock on"}</button>} />}
    </div>
  );
}
