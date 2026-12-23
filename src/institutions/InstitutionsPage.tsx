import { useEffect, useState } from "react";
import { claims } from "../auth/client";
import { load, loadControls, ask, approve, reject, withdraw, type View, type Institution, type ChangeRequest, type Module, type Control } from "./api";
import { bankHost, slugOk, suggestSlug } from "../shared/slug";
import ChangeTable from "../shared/ChangeTable";
import Products from "./Products";
import Decisions from "../shared/Decisions";

const fmt = (iso: string) => new Date(iso).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" });
const day = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { dateStyle: "medium" });
const describe = (r: ChangeRequest) =>
  r.op === "institution.provision" ? `Create ${r.target_label}`
  : r.op === "market.set" ? `Yearly cost wording: ${r.target_label}`
  : r.op === "institution.invite_admin" ? `Invite an admin to ${r.target_label}`
  : r.op === "institution.approve" ? `Approve ${r.target_label}`
  : r.op === "institution.suspend" ? `Suspend ${r.target_label}`
  : r.op === "institution.set_bid_disclosure" ? `${r.target_label.split(":")[0]} bids ${r.args.bid_disclosure === "anonymous" ? "anonymously" : "with its name"}`
  : r.op === "institution.set_anonymous_bids" ? `Switch anonymous bids ${r.args.allowed ? "on" : "off"} for every bank`
  : r.op === "institution.move_to_own_realm" ? `Own sign-in for ${r.target_label}`
  : r.op === "institution.set_products" ? `Products for ${r.target_label}`
  : r.op === "four_eyes.lock" ? `Lock four-eyes on: ${r.target_label.split(":")[0]}, ${String(r.args.category)}`
  : r.op === "four_eyes.unlock" ? `Unlock four-eyes: ${r.target_label.split(":")[0]}, ${String(r.args.category)}`
  : `${r.target_label} → ${String(r.args.status)} (${String(r.args.plan_tier ?? "standard")})${r.args.valid_to ? ` until ${day(String(r.args.valid_to))}` : ""}`;

export default function InstitutionsPage() {
  const [view, setView] = useState<View | null>(null);
  const [error, setError] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const me = claims()?.email?.toLowerCase() ?? "";
  const refresh = () => load().then((v) => { setView(v); setError(""); }).catch((e) => setError(e.message));
  useEffect(() => { refresh(); }, []);

  if (error && !view) return <main className="shell"><p className="fatal" role="alert">{error}</p></main>;
  if (!view) return <main className="shell"><p className="muted">Loading banks…</p></main>;

  const pending = view.requests.filter((r) => r.status === "pending");
  const decided = view.requests.filter((r) => r.status !== "pending").slice(0, 30);
  // A pending lock or product change holds up only its own section, not the bank.
  const waitingFor = (key: string) => pending.some((r) => !r.op.startsWith("four_eyes.") && r.op !== "institution.set_products"
    && (r.target_key === key || r.target_key.startsWith(`${key}:`)));
  const lockWaiting = (iid: string) => new Set(pending.filter((r) => r.op.startsWith("four_eyes.")
    && String(r.args.institution_id) === iid).map((r) => String(r.args.category)));

  return (
    <main className="shell">
      <header className="top"><h1>Banks</h1><p className="who">Signed in as {me}</p></header>
      <p className="lead muted">Every change here needs a second admin to approve it before it reaches the portal.</p>
      {notice && <p className="hint" role="status">{notice}</p>}

      {pending.length > 0 && (
        <section className="history">
          <h2>Waiting for a second approver</h2>
          <ul className="board">{pending.map((r) => <Pending key={r.id} r={r} mine={r.maker_email.toLowerCase() === me} onDone={(msg) => { setNotice(msg ?? ""); refresh(); }} />)}</ul>
        </section>
      )}

      {typeof view.anonymous_bids === "boolean" && (
        <AnonymousBids on={view.anonymous_bids} waiting={pending.some((r) => r.op === "institution.set_anonymous_bids")} onDone={refresh} />
      )}

      <section className="history">
        <h2>All banks</h2>
        {view.institutions.length === 0 ? <p className="muted empty">No banks yet.</p> : (
          <ul className="board">
            {view.institutions.map((i) => (
              <li key={i.institution_id} className={`breaker ${i.approved ? "on" : "off"}`}>
                <button className="row-btn" aria-expanded={open === i.institution_id} onClick={() => setOpen(open === i.institution_id ? null : i.institution_id)}>
                  <span className="text">
                    <strong>{i.name}</strong>
                    <span className="muted"> · {i.onboarding_stage} · {i.active_members} active user{i.active_members === 1 ? "" : "s"} · {i.entitlements.filter((e) => e.status === "active" || e.status === "trial").length} module(s){i.products_on == null ? "" : ` · ${i.products_on || "no"} product${i.products_on === 1 ? "" : "s"}`} · bids {i.bid_disclosure !== "anonymous" ? "named" : view.anonymous_bids === false ? "named (anonymous bids are off)" : "anonymously"}</span>
                  </span>
                  <span aria-hidden>{open === i.institution_id ? "−" : "+"}</span>
                </button>
                {open === i.institution_id && <>
                  <Detail inst={i} catalog={view.catalog} busy={waitingFor(i.institution_id)} onDone={refresh} />
                  <Products inst={i} waiting={pending.some((r) => r.op === "institution.set_products" && r.args.institution_id === i.institution_id)} onDone={refresh} />
                  <Controls inst={i} waiting={lockWaiting(i.institution_id)} onDone={refresh} />
                </>}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="history">
        <h2>Decisions</h2>
        <Decisions empty="None yet. Every request and decision is logged with who made it and why."
          items={decided.map((r) => ({
            id: r.id, title: describe(r), when: r.decided_at, note: r.decision_note ?? r.reason,
            outcome: `${r.status}${r.checker_email ? ` by ${r.checker_email}` : ""} (asked by ${r.maker_email})`,
            body: <ChangeTable r={r} decided />,
          }))} />
      </section>
    </main>
  );
}

/** One switch for every bank (portal-api db/113). Off: new bids carry the bank's name, whatever its own mode is. */
function AnonymousBids({ on, waiting, onDone }: { on: boolean; waiting: boolean; onDone: () => void }) {
  const [asking, setAsking] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  return (
    <section className="history">
      <h2>Bank anonymity</h2>
      <ul className="board"><li className={`breaker ${on ? "on" : "off"}`}>
        <div className="row">
          <div className="text">
            <h2>Anonymous bids: {on ? "On" : "Off"}</h2>
            <p>{on ? "Each bank bids the way it is set below: with its name or anonymously."
              : "Every bank bids with its name. The choice made for each bank is kept and comes back when this is on."}</p>
          </div>
          {!asking && !waiting && <button className="ghost" onClick={() => setAsking(true)}>{on ? "Ask to switch off" : "Ask to switch on"}</button>}
        </div>
        {waiting && <p className="hint">A change is waiting for a second admin.</p>}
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
      </li></ul>
    </section>
  );
}

export function Pending({ r, mine, onDone }: { r: ChangeRequest; mine: boolean; onDone: (msg?: string) => void }) {
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const run = async (fn: () => Promise<unknown>) => { setBusy(true); setErr(""); try { await fn(); onDone(); } catch (e) { setErr((e as Error).message); setBusy(false); } };
  return (
    <li className="breaker on">
      <div className="text">
        <h2>{describe(r)}</h2>
        <p>Asked by {r.maker_email} · {fmt(r.created_at)}</p>
        <p className="reason">“{r.reason}”</p>
        <ChangeTable r={r} />
      </div>
      <div className="confirm">
        {mine ? <p className="hint">You asked for this, so someone else must approve it.</p> : <>
          <label htmlFor={`n-${r.id}`}>Note (required to reject)</label>
          <textarea id={`n-${r.id}`} rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
        </>}
        {err && <p className="err" role="alert">{err}</p>}
        <div className="actions">
          {mine ? <button className="ghost" disabled={busy} onClick={() => run(() => withdraw(r))}>Withdraw</button> : <>
            <button className="ghost" disabled={busy || note.trim().length < 10} onClick={() => run(() => reject(r, note.trim()))}>Reject</button>
            <button className={r.op === "institution.suspend" ? "primary destructive" : "primary"} disabled={busy} onClick={async () => {
              setBusy(true); setErr("");
              try {
                const out = await approve(r, note.trim());
                const i = out.invite;
                onDone(!i ? undefined : "error" in i ? `Created, but the invitation was not sent: ${i.error}`
                  : i.email_sent ? "Invitation emailed to the new admin." : "Created, but the email did not leave. Ask again to re-send.");
              } catch (e) { setErr((e as Error).message); setBusy(false); }
            }}>
              {busy ? "Working…" : "Approve and apply"}
            </button>
          </>}
        </div>
      </div>
    </li>
  );
}

function Detail({ inst, catalog, busy, onDone }: { inst: Institution; catalog: Module[]; busy: boolean; onDone: () => void }) {
  const [form, setForm] = useState<null | "approve" | "suspend" | "module" | "admin" | "disclosure" | "realm">(null);
  const anonymous = inst.bid_disclosure === "anonymous";
  return (
    <div className="confirm">
      <p>{inst.legal_name} · {inst.institution_type} · {inst.country}{inst.primary_contact_email ? ` · ${inst.primary_contact_name ?? ""} <${inst.primary_contact_email}>` : ""}</p>
      <p>{inst.keycloak_realm ? `Signs in at ${bankHost(String(inst.portal_slug))} (own rules)` : "Signs in through Ficium's shared sign-in"}</p>
      {inst.suspension_reason && <p className="consequence">Suspended: “{inst.suspension_reason}”</p>}
      <p><strong>Bids:</strong> {anonymous
        ? "anonymously. Borrowers see \"Anonymous institution\" until they accept; the bank sees anonymous borrowers."
        : "with its name. Borrowers see the bank's name; a borrower who agreed is named to the bank once it bids."}</p>
      <ul className="board">
        {catalog.map((m) => {
          const e = inst.entitlements.find((x) => x.module_code === m.module_code);
          return <li key={m.module_code} className="breaker on"><div className="text"><h2>{m.name}<span className="tag">{m.module_code}</span></h2>
            <p>{e ? `${e.status} · ${e.plan_tier}${e.valid_to ? ` · until ${day(e.valid_to)}` : ""}` : "Not granted"}</p></div></li>;
        })}
      </ul>
      {busy ? <p className="hint">A change for this bank is waiting for approval.</p>
        : form ? <Ask kind={form} inst={inst} catalog={catalog} onCancel={() => setForm(null)} onDone={onDone} />
        : <div className="actions left">
            {!inst.approved && <button className="ghost" onClick={() => setForm("approve")}>Ask to approve</button>}
            {inst.onboarding_stage !== "suspended" && <button className="ghost" onClick={() => setForm("suspend")}>Ask to suspend</button>}
            <button className="ghost" onClick={() => setForm("module")}>Change a module</button>
            <button className="ghost" onClick={() => setForm("disclosure")}>{anonymous ? "Ask to bid with its name" : "Ask to bid anonymously"}</button>
            {!inst.keycloak_realm && <button className="ghost" onClick={() => setForm("realm")}>Move to its own sign-in</button>}
            {(inst.active_admins ?? inst.active_members) < 2 && <button className="ghost" onClick={() => setForm("admin")}>
              {(inst.active_admins ?? inst.active_members) === 0 ? "Invite a first admin" : "Invite a second admin"}</button>}
          </div>}
    </div>
  );
}

function Ask({ kind, inst, catalog, onCancel, onDone }: { kind: "approve" | "suspend" | "module" | "admin" | "disclosure" | "realm"; inst: Institution; catalog: Module[]; onCancel: () => void; onDone: () => void }) {
  const [slug, setSlug] = useState(suggestSlug(inst.name));
  const [reason, setReason] = useState("");
  const [code, setCode] = useState(catalog[0]?.module_code ?? "");
  const [status, setStatus] = useState("active");
  const [tier, setTier] = useState("standard");
  const [until, setUntil] = useState("");
  const [email, setEmail] = useState("");
  const [fullName, setFullName] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const op = kind === "approve" ? "institution.approve" : kind === "suspend" ? "institution.suspend"
    : kind === "admin" ? "institution.invite_admin" : kind === "disclosure" ? "institution.set_bid_disclosure"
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
          ...(kind === "realm" && { portal_slug: slug }) });
        onDone();
      } catch (x) { setErr((x as Error).message); setBusy(false); }
    }}>
      {kind === "suspend" && <p className="consequence">Once approved, {inst.name} can no longer use the portal or bid.</p>}
      {kind === "disclosure" && <p className="consequence">{nextMode === "anonymous"
        ? `Once approved, ${inst.name}'s new bids show borrowers "Anonymous institution" (no name or logo) until the borrower accepts, and ${inst.name} sees only anonymous borrowers.`
        : `Once approved, ${inst.name}'s new bids show its name, and borrowers who agreed are named to ${inst.name} once it bids.`} Bids already placed keep their mode.</p>}
      {kind === "admin" && <>
        <p className="consequence">{inst.name} has no active users. Once approved, this person becomes its administrator and is emailed a link to set a password; they then invite their own team.</p>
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
        <select id="m-code" value={code} onChange={(e) => setCode(e.target.value)}>{catalog.map((m) => <option key={m.module_code} value={m.module_code}>{m.name}</option>)}</select>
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
 * its portal (Setup › Controls); here Ficium can lock one ON for this bank, so the bank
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

  const screens = [...new Set((items ?? []).map((c) => c.screen))];
  const off = (items ?? []).filter((c) => !c.enabled).length;
  return (
    <div className="confirm">
      <h2>Four-eyes controls</h2>
      <p className="muted">{inst.name} switches these in its portal (Setup › Controls). Lock one on to hold this bank to it.
        {items && ` ${items.length} controls · ${items.length - off} on · ${off} off.`}</p>
      {err && <p className="err" role="alert">{err}</p>}
      {!items && !err && <p className="muted">Loading controls…</p>}
      {screens.map((screen) => (
        <div key={screen}>
          <p className="tag">{screen}</p>
          <ul className="board">
            {items!.filter((c) => c.screen === screen).map((c) => {
              const state = c.platform_locked ? "Locked for every bank"
                : c.ficium_locked ? `Locked on by Ficium: “${c.ficium_reason ?? ""}”`
                : c.enabled ? "On (bank's choice)" : "Off (bank's choice)";
              return (
                <li key={c.category} className={`breaker ${c.enabled ? "on" : "off"}`}>
                  <div className="text">
                    <h2>{c.label}<span className="tag">{c.category}</span></h2>
                    <p>{state}</p>
                  </div>
                  {!c.platform_locked && (waiting.has(c.category)
                    ? <p className="hint">Waiting for a second approver.</p>
                    : <div className="actions">
                        <button className="ghost" onClick={() => { setForm({ c, lock: !c.ficium_locked }); setReason(""); }}>
                          {c.ficium_locked ? "Ask to unlock" : "Ask to lock on"}
                        </button>
                      </div>)}
                </li>
              );
            })}
          </ul>
        </div>
      ))}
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
    </div>
  );
}
