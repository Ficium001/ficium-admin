import { useState } from "react";
import { load, review, askProvision, resendInvite, type Application, type Status, type Admin } from "./api";
import { inviteText } from "./invites";
import { bankHost, slugOk, suggestSlug } from "../shared/slug";
import { useLoad } from "../shared/useLoad";
import List, { optionsFrom } from "../ui/List";
import Page, { Facts, Pending, WaitingNote, useTab } from "../ui/Page";

const fmt = (iso: string) => new Date(iso).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" });
const LABEL: Record<Status, string> = {
  submitted: "New", in_review: "In review", info_requested: "Waiting for information",
  approved: "Approved, awaiting contract", rejected: "Rejected", provisioned: "Provisioned",
};
const TYPE: Record<string, string> = {
  commercial_bank: "Commercial bank", fintech: "Fintech", micro_credit: "Micro-credit", leasing: "Leasing",
  insurance: "Insurance", cooperative: "Cooperative", other: "Other",
};
const TONE: Partial<Record<Status, string>> = { submitted: "warn", info_requested: "warn", approved: "ok", provisioned: "ok", rejected: "danger" };
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const MAX_ADMINS = 10;
/** The admins a provisioned application has, for re-sending invitations. */
const createdAdmins = (a: Application): string[] => a.provisioned_admins?.map((x) => x.email)
  ?? [a.contact_email, a.second_admin_email].filter((e): e is string => !!e);

/** Applications to join: open ones to review, closed ones for the record. Creating the bank is decided in Approvals. */
export default function ApplicationsPage() {
  const tab = useTab("applications") as "open" | "closed";
  return <Applications key={tab} tab={tab} />;
}

function Applications({ tab }: { tab: "open" | "closed" }) {
  const { data: view, error, reload } = useLoad(() => load(tab), [tab]);
  const [notice, setNotice] = useState("");
  if (!view) return <Pending id="applications" error={error} retry={reload} />;
  const waiting = (id: string) => view.requests.some((r) => r.status === "pending" && r.target_key === id);
  return (
    <Page id="applications" tab={tab}>
      {notice && <p className="status ok" role="status">{notice}</p>}
      <List id={`applications-${tab}`} label="Applications" items={view.applications} rowKey={(a) => a.request_id}
        empty={tab === "open" ? "No open applications. A new one appears here as soon as it is sent." : "No closed applications."}
        initialSort={{ key: "applied", dir: "desc" }}
        search={(a) => [a.institution_name, a.reference, a.contact_name, a.contact_email, a.reg_number, a.country].join(" ")} searchHint="Search by name, reference or contact"
        filters={[
          { key: "status", label: "Status", options: optionsFrom(view.applications, (a) => a.status, (v) => LABEL[v as Status]), test: (a, v) => a.status === v },
          { key: "type", label: "Type", options: optionsFrom(view.applications, (a) => a.institution_type, (v) => TYPE[v] ?? v), test: (a, v) => a.institution_type === v },
        ]}
        columns={[
          { key: "name", label: "Institution", sort: (a) => a.institution_name, cell: (a) => <><strong>{a.institution_name}</strong><span className="sub">{TYPE[a.institution_type] ?? a.institution_type}, {a.country}</span></> },
          { key: "status", label: "Status", sort: (a) => a.status, cell: (a) => <span className="pills"><span className={`pill ${TONE[a.status] ?? ""}`}>{LABEL[a.status]}</span>{waiting(a.request_id) && <span className="pill warn">Waiting for approval</span>}</span> },
          { key: "ref", label: "Reference", sort: (a) => a.reference, cell: (a) => a.reference },
          { key: "contact", label: "Applicant", sort: (a) => a.contact_name, cell: (a) => a.contact_name },
          { key: "applied", label: "Applied", sort: (a) => a.verified_at ?? a.created_at, cell: (a) => fmt(a.verified_at ?? a.created_at) },
        ]}
        expand={(a, close) => <Detail a={a} busy={waiting(a.request_id)} onDone={(msg) => { setNotice(msg ?? ""); close(); void reload(); }} />} />
    </Page>
  );
}

function Detail({ a, busy, onDone }: { a: Application; busy: boolean; onDone: (msg?: string) => void }) {
  const [form, setForm] = useState<null | Status | "provision">(null);
  const [err, setErr] = useState("");
  const [working, setWorking] = useState(false);
  const can = (to: Status) => ({
    submitted: ["in_review", "info_requested", "approved", "rejected"],
    in_review: ["info_requested", "approved", "rejected"],
    info_requested: ["in_review", "approved", "rejected"],
    approved: ["in_review", "rejected"],
  } as Record<string, string[]>)[a.status]?.includes(to) ?? false;
  const quick = async (to: Status) => {
    setWorking(true); setErr("");
    try { await review(a, to, ""); onDone(); } catch (e) { setErr((e as Error).message); setWorking(false); }
  };
  return (
    <div className="stack">
      <Facts rows={[
        ["Type", TYPE[a.institution_type] ?? a.institution_type], ["Country", a.country], ["Regulated by", a.regulator ? regulatorLabel(a) : null],
        ["Registration number", a.reg_number], ["Website", a.website],
        ["Applicant (first admin)", <>{a.contact_name}{a.contact_role ? `, ${a.contact_role}` : ""}<span className="sub">{a.contact_email}{a.contact_phone ? `, ${a.contact_phone}` : ""}</span></>],
        ["Second admin", a.second_admin_email ? <>{a.second_admin_name}<span className="sub">{a.second_admin_email}</span></> : "Not given yet: add it when creating the bank"],
        ["Administrators created", a.provisioned_admins ? a.provisioned_admins.map((x) => `${x.name} <${x.email}>`).join(", ") : null],
      ]} />
      {a.admin_domain_warning && <p className="err" role="note">Check: {a.admin_domain_warning}</p>}
      {a.message && <p className="reason">“{a.message}”</p>}
      {a.review_note && <p className="consequence">Last note: “{a.review_note}”</p>}
      {a.status === "provisioned" && <p>Provisioned {a.provisioned_at ? fmt(a.provisioned_at) : ""} under contract {a.contract_reference}.</p>}
      {err && <p className="err" role="alert">{err}</p>}

      {busy ? <WaitingNote>Creating this bank is waiting for a second admin.</WaitingNote>
        : form === "provision" ? <Provision a={a} onCancel={() => setForm(null)} onDone={onDone} />
        : form ? <Note a={a} to={form} onCancel={() => setForm(null)} onDone={onDone} />
        : <div className="actions left">
            {can("in_review") && <button className="ghost" disabled={working} onClick={() => quick("in_review")}>{a.status === "approved" ? "Back to review" : "Start review"}</button>}
            {can("info_requested") && <button className="ghost" disabled={working} onClick={() => setForm("info_requested")}>Ask for information</button>}
            {can("approved") && <button className="ghost" disabled={working} onClick={() => setForm("approved")}>Approve application</button>}
            {a.status === "approved" && <button className="primary" onClick={() => setForm("provision")}>Contract signed: create the bank</button>}
            {can("rejected") && <button className="ghost destructive-ghost" disabled={working} onClick={() => setForm("rejected")}>Reject</button>}
            {a.status === "provisioned" && createdAdmins(a).map((email) => (
              <button key={email} className="ghost" disabled={working} onClick={async () => {
                setWorking(true); setErr("");
                try { onDone(inviteText({ email, ...(await resendInvite(email, a.institution_id)).invite })); } catch (e) { setErr((e as Error).message); setWorking(false); }
              }}>Re-send invitation to {email}</button>))}
          </div>}
    </div>
  );
}

function Note({ a, to, onCancel, onDone }: { a: Application; to: Status; onCancel: () => void; onDone: () => void }) {
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const required = to === "rejected" || to === "info_requested";
  return (
    <form className={`confirm ${to === "rejected" ? "grave" : ""}`} onSubmit={async (e) => {
      e.preventDefault(); setBusy(true); setErr("");
      try { await review(a, to, note.trim()); onDone(); } catch (x) { setErr((x as Error).message); setBusy(false); }
    }}>
      {to === "approved" && <p className="hint">Approving creates nothing. After the contract is signed, ask to create the bank.</p>}
      {to === "info_requested" && <p className="hint">Contact the applicant yourself; this records what you asked for.</p>}
      <label htmlFor="r-note">{required ? "Why? (required)" : "Note (optional)"}</label>
      <textarea id="r-note" rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
      {err && <p className="err" role="alert">{err}</p>}
      <div className="actions">
        <button type="button" className="ghost" disabled={busy} onClick={onCancel}>Cancel</button>
        <button type="submit" className={to === "rejected" ? "primary destructive" : "primary"}
          disabled={busy || (required && note.trim().length < 10)}>{busy ? "Saving…" : LABEL[to]}</button>
      </div>
    </form>
  );
}

/** What is wrong with administrator i (null = fine). Names and emails already trimmed/lower-cased. */
/** "Bank of Mauritius (BOM)"; the code alone if the name didn't come back (portal db/097). */
export const regulatorLabel = (a: Pick<Application, "regulator" | "regulator_name">) =>
  a.regulator_name ? `${a.regulator_name} (${a.regulator})` : (a.regulator ?? "");

export function adminProblem(list: Admin[], i: number): string | null {
  const x = list[i]!;
  if (!x.name && !x.email) return "Enter a name and a work email";
  if (x.name.length < 2) return "Name is too short";
  if (!EMAIL.test(x.email)) return "Email is not valid";
  if (list.findIndex((y) => y.email === x.email) !== i) return "Same email as another administrator";
  return null;
}
export const adminsValid = (list: Admin[]) =>
  list.length >= 2 && list.length <= MAX_ADMINS && list.every((_, i) => adminProblem(list, i) === null);

export function Provision({ a, onCancel, onDone }: { a: Application; onCancel: () => void; onDone: () => void }) {
  const [contract, setContract] = useState("");
  const [slug, setSlug] = useState(suggestSlug(a.institution_name));
  const [model, setModel] = useState("saas");
  const [reason, setReason] = useState("");
  // Prefilled with the application's two administrators; staff can correct, add or remove.
  const [admins, setAdmins] = useState<Admin[]>([
    { name: a.contact_name, email: a.contact_email },
    { name: a.second_admin_name ?? "", email: a.second_admin_email ?? "" },
  ]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const clean = admins.map((x) => ({ name: x.name.trim(), email: x.email.trim().toLowerCase() }));
  const problem = (i: number) => adminProblem(clean, i);
  const adminsOk = adminsValid(clean);
  const set = (i: number, k: keyof Admin, v: string) =>
    setAdmins(admins.map((x, j) => (j === i ? { ...x, [k]: v } : x)));
  return (
    <form className="confirm" onSubmit={async (e) => {
      e.preventDefault(); setBusy(true); setErr("");
      try {
        await askProvision(a, contract.trim(), model, reason.trim(), clean, slug);
        onDone();
      } catch (x) { setErr((x as Error).message); setBusy(false); }
    }}>
      <p className="consequence">Once a second Ficium admin approves, {a.institution_name} is created (unapproved, in onboarding) with the administrators below. Each is emailed a set-password link. A bank needs at least two: changes to its users are four-eyes. The bank's administrators then add their own staff in the portal.</p>
      <fieldset className="admins">
        <legend>Administrators ({admins.length})</legend>
        {admins.map((x, i) => (
          <div key={i} className="admin-row">
            <label htmlFor={`p-an-${i}`}>{i === 0 ? "Primary administrator" : `Administrator ${i + 1}`}: name</label>
            <input id={`p-an-${i}`} maxLength={200} value={x.name} onChange={(e) => set(i, "name", e.target.value)} />
            <label htmlFor={`p-ae-${i}`}>Work email</label>
            <input id={`p-ae-${i}`} type="email" maxLength={254} value={x.email} onChange={(e) => set(i, "email", e.target.value)} />
            {(x.name || x.email) && problem(i) && <p className="err">{problem(i)}</p>}
            {admins.length > 2 && (
              <button type="button" className="ghost" disabled={busy}
                onClick={() => setAdmins(admins.filter((_, j) => j !== i))}>Remove {x.name.trim() || "this administrator"}</button>
            )}
          </div>
        ))}
        {admins.length < MAX_ADMINS && (
          <button type="button" className="ghost" disabled={busy}
            onClick={() => setAdmins([...admins, { name: "", email: "" }])}>Add an administrator</button>
        )}
      </fieldset>
      <label htmlFor="p-slug">Sign-in address</label>
      <input id="p-slug" maxLength={30} value={slug} onChange={(e) => setSlug(e.target.value.trim().toLowerCase())} />
      <p className="hint">The bank&apos;s staff sign in at <b>{slug ? bankHost(slug) : "…"}</b>, with sign-in rules the bank sets itself. It can&apos;t be changed later.</p>
      {slug && !slugOk(slug) && <p className="err">3-30 lowercase letters, digits or single hyphens, starting with a letter.</p>}
      <label htmlFor="p-contract">Signed contract reference</label>
      <input id="p-contract" maxLength={100} value={contract} onChange={(e) => setContract(e.target.value)} />
      <label htmlFor="p-model">Deployment</label>
      <select id="p-model" value={model} onChange={(e) => setModel(e.target.value)}>
        <option value="saas">Standard: shared, hosted by Ficium</option>
        <option value="paas">Dedicated: own database, run by Ficium</option>
        <option value="on_prem">On-premise: client data in the bank's own database</option>
      </select>
      {model === "on_prem" && <p className="hint">Same portal. The bank connects its own Oracle, PostgreSQL, SQL Server or MySQL database before its first bid; Ficium never stores its clients.</p>}
      <label htmlFor="p-reason">Why?</label>
      <textarea id="p-reason" rows={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
      <p className="hint">A second admin must approve this before anything is created.</p>
      {err && <p className="err" role="alert">{err}</p>}
      <div className="actions">
        <button type="button" className="ghost" disabled={busy} onClick={onCancel}>Cancel</button>
        <button type="submit" className="primary" disabled={busy || contract.trim().length < 3 || reason.trim().length < 10 || !adminsOk || !slugOk(slug)}>
          {busy ? "Sending…" : "Send for approval"}
        </button>
      </div>
    </form>
  );
}
