import { useCallback, useState } from "react";
import History from "../shared/History";
import { useLoad } from "../shared/useLoad";
import List, { optionsFrom } from "../ui/List";
import Page, { Facts, Pending, WaitingNote } from "../ui/Page";
import { useParts } from "../ui/route";
import { search, openClient, requestAccess, type ClientRow, type Client } from "./api";

const MIN_REASON = 10;
const fmt = (s: string | null) => (s ? new Date(s).toLocaleString("en-MU", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "Never");
const mur = (n: number) => `MUR ${Number(n).toLocaleString("en-MU")}`;
const cap = (s: string) => { const t = s.replace(/_/g, " "); return t.charAt(0).toUpperCase() + t.slice(1); };
const access = (r: { suspended: boolean; closed: boolean }) => (r.closed ? "Closed" : r.suspended ? "Suspended" : "Active");
const KYC: Record<string, string> = { verified: "ok", rejected: "danger", pending: "warn", under_review: "warn" };

// The last results, so opening a borrower and coming back doesn't search (and record a search) again.
let last: { term: string; rows: ClientRow[] } | null = null;

export default function ClientsPage() {
  const id = useParts()[1];
  return id ? <ClientView key={id} id={id} /> : <Lookup />;
}

function Lookup() {
  const [q, setQ] = useState(last?.term ?? "");
  const [found, setFound] = useState(last);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const term = q.trim();
  const run = useCallback(async (t: string) => {
    setErr(""); setBusy(true);
    try { last = { term: t, rows: (await search(t)).clients }; setFound(last); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  }, []);
  return (
    <Page id="clients">
      <form className="list-tools" onSubmit={(e) => { e.preventDefault(); if (term.length >= 3) void run(term); }}>
        <div className="list-search" style={{ maxWidth: 460, flexBasis: 320 }}>
          <label htmlFor="client-q" className="sr-only">Search borrowers</label>
          <input id="client-q" type="search" value={q} onChange={(e) => setQ(e.target.value)} maxLength={100} style={{ paddingLeft: 12 }}
            placeholder="Email, name or borrower id (3 characters or more)" autoComplete="off" />
        </div>
        <button type="submit" className="primary" disabled={busy || term.length < 3}>{busy ? "Searching…" : "Search"}</button>
      </form>
      {err && <p className="err" role="alert">{err}</p>}
      {!found ? <p className="empty-box">Search for a borrower to see their account, requests and access.</p> : (
        <List key={found.term} id={`borrowers-${found.term}`} label={`Borrowers matching “${found.term}”`} items={found.rows} rowKey={(r) => r.client_id} href={(r) => `#clients/${r.client_id}`} empty={`No borrower matches “${found.term}”.`}
          filters={[
            { key: "kyc", label: "KYC", options: optionsFrom(found.rows, (r) => r.kyc_status, cap), test: (r, v) => r.kyc_status === v },
            { key: "access", label: "Access", options: optionsFrom(found.rows, access), test: (r, v) => access(r) === v },
          ]}
          columns={[
            { key: "name", label: "Borrower", sort: (r) => r.full_name, cell: (r) => <><strong>{r.full_name ?? "Unnamed borrower"}</strong><span className="sub">{r.email ?? "No email"}</span></> },
            { key: "kyc", label: "KYC", sort: (r) => r.kyc_status, cell: (r) => <span className={`pill ${KYC[r.kyc_status] ?? ""}`}>{cap(r.kyc_status)}</span> },
            { key: "access", label: "Access", sort: access, cell: (r) => <span className={`pill ${r.suspended && !r.closed ? "danger" : ""}`}>{access(r)}</span> },
            { key: "joined", label: "Joined", sort: (r) => r.created_at, cell: (r) => fmt(r.created_at) },
          ]} />
      )}
    </Page>
  );
}

const BACK = { href: "#clients", label: "Borrowers" };

function ClientView({ id }: { id: string }) {
  const { data, error, reload } = useLoad(() => openClient(id), [id]);
  if (!data) return <Pending id="clients" back={BACK} error={error} retry={reload} />;
  const c = data.client;
  const pending = data.requests.find((r) => r.status === "pending");
  return (
    <Page id="clients" back={BACK} title={c.full_name ?? "Unnamed borrower"} about={c.email ?? "No email"}
      actions={<span className="pills"><span className={`pill ${KYC[c.kyc_status] ?? ""}`}>KYC {cap(c.kyc_status).toLowerCase()}</span>
        <span className={`pill ${c.closed_at ? "" : c.suspended ? "danger" : "ok"}`}>{access({ suspended: c.suspended, closed: !!c.closed_at })}</span></span>}>
      <Facts rows={[
        ["Email confirmed", c.email_confirmed ? "Yes" : "No"], ["Phone", c.phone_last4 ? `Ends in ${c.phone_last4}` : null], ["Country", c.country], ["Joined", fmt(c.created_at)],
        ["Last sign-in", fmt(c.last_sign_in_at)], ["Closed", c.closed_at ? `${fmt(c.closed_at)}. Records kept until ${c.retain_until}` : null], ["Borrower id", <code>{c.client_id}</code>],
      ]} />

      <section className="section"><h2>Requests</h2>
        <List id="client-requests" label="Recent requests" items={c.recent_requests} rowKey={(r) => r.id} empty="No requests." initialSort={{ key: "at", dir: "desc" }}
          filters={[{ key: "status", label: "Status", options: optionsFrom(c.recent_requests, (r) => r.status, cap), test: (r, v) => r.status === v }]}
          columns={[
            { key: "product", label: "Product", sort: (r) => r.product_type, cell: (r) => <strong>{cap(r.product_type)}</strong> },
            { key: "amount", label: "Amount", num: true, sort: (r) => Number(r.amount), cell: (r) => mur(r.amount) },
            { key: "status", label: "Status", sort: (r) => r.status, cell: (r) => <span className="pill">{cap(r.status)}</span> },
            { key: "at", label: "Posted", sort: (r) => r.created_at, cell: (r) => fmt(r.created_at) },
          ]} />
        {Object.keys(c.requests).length > 0 && <p className="hint" style={{ marginTop: 10 }}>All time: {Object.entries(c.requests).map(([s, n]) => `${n} ${s.replace(/_/g, " ")}`).join(", ")}.</p>}
      </section>

      <section className="section"><h2>Access</h2>
        {pending ? <WaitingNote id={pending.id}>{pending.action === "suspend" ? "A suspension" : "A reinstatement"} is waiting for a second admin.</WaitingNote>
          : c.closed_at ? <p className="muted">The account is closed. Nothing to change.</p>
          : data.can_request ? <AskForm client={c} onDone={reload} />
          : <p className="muted">You can look borrowers up but not suspend or reinstate them.</p>}
      </section>
      {data.requests.some((r) => r.status !== "pending") && <section className="section"><h2>Access history</h2>
        <History id="client-access" label="Access history" items={data.requests.filter((r) => r.status !== "pending").map((r) => ({
          id: r.id, title: r.action === "suspend" ? "Suspend" : "Reinstate", outcome: r.status, by: r.checker, asked: r.maker, when: r.decided_at ?? r.created_at, reason: r.reason, note: r.decision_note }))} />
      </section>}
    </Page>
  );
}

function AskForm({ client, onDone }: { client: Client; onDone: () => void }) {
  const action = client.suspended ? "reinstate" : "suspend";
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const short = reason.trim().length < MIN_REASON;
  const go = async () => {
    setBusy(true); setErr("");
    try { await requestAccess(client.client_id, action, reason.trim()); onDone(); } catch (e) { setErr((e as Error).message); setBusy(false); }
  };
  return (
    <div className="confirm" role="group" aria-label={action === "suspend" ? "Suspend borrower" : "Reinstate borrower"}>
      <p>
        {action === "suspend"
          ? "Suspending blocks sign-in, ends every session and closes requests still out for offers. A second admin must approve before anything happens."
          : "Reinstating lets the borrower sign in again. Closed requests stay closed. A second admin must approve before anything happens."}
      </p>
      <label htmlFor="access-reason">Your reason (recorded, and shown to the approver)</label>
      <textarea id="access-reason" rows={3} maxLength={2000} value={reason} onChange={(e) => setReason(e.target.value)}
        placeholder={action === "suspend" ? "What you found and why the account must be blocked" : "Why the borrower should have access again"} />
      {err && <p className="err" role="alert">{err}</p>}
      <div className="actions">
        <button type="button" className={action === "suspend" ? "primary destructive" : "primary"} disabled={busy || short} onClick={go}>
          {busy ? "Sending…" : action === "suspend" ? "Ask to suspend" : "Ask to reinstate"}
        </button>
      </div>
    </div>
  );
}
