import { useEffect, useState } from "react";
import { useLoad } from "../shared/useLoad";
import List from "../ui/List";
import Page, { Facts, Fold, Pending, useTab } from "../ui/Page";
import { useParts } from "../ui/route";
import { listCases, openCase, decide, type CaseRow, type Case, type Decision } from "./api";

const MIN_REASON = 10;
const fmt = (s: string) => new Date(s).toLocaleString("en-MU", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const DOCS: [keyof Case["documents"], string][] = [["id", "Identity document"], ["selfie", "Selfie"], ["proof_of_address", "Proof of address"], ["permit", "Residence or work permit"]];

const BACK = { href: "#reviews", label: "KYC reviews" };
const risk = (n: number | null) => (n == null ? "" : n >= 70 ? "danger" : n >= 40 ? "warn" : "ok");

export default function ReviewsPage() {
  const tab = useTab("reviews");
  const asked = useParts()[1];
  return asked && asked !== tab ? <CaseView key={asked} id={asked} /> : <Queue tab={tab} />;
}

function Queue({ tab }: { tab: string }) {
  const { data, error, reload } = useLoad(listCases);
  if (!data) return <Pending id="reviews" error={error} retry={reload} />;
  const waiting = data.cases.filter((r) => r.waiting && !r.decision);
  const list = tab === "decided" ? data.cases.filter((r) => !r.waiting || r.decision) : waiting;
  return (
    <Page id="reviews" tab={tab} counts={{ waiting: waiting.length }}>
      <List key={tab} id={`reviews-${tab}`} label="KYC reviews" items={list} rowKey={(r) => r.submission_id} href={(r) => `#reviews/${r.submission_id}`}
        empty={tab === "decided" ? "Nothing decided in the last 30 days." : "Nothing is waiting for review."} initialSort={{ key: "at", dir: tab === "decided" ? "desc" : "asc" }}
        search={(r) => [r.full_name, r.document_type, r.document_last4, ...r.flags, r.decision?.reviewer].join(" ")} searchHint="Search by name, document or flag"
        filters={[
          { key: "risk", label: "Risk", options: [{ value: "danger", label: "High (70 or more)" }, { value: "warn", label: "Medium (40 to 69)" }, { value: "ok", label: "Low (under 40)" }], test: (r, v) => risk(r.risk_score) === v },
          ...(tab === "decided" ? [{ key: "decision", label: "Decision", options: [{ value: "verified", label: "Verified" }, { value: "rejected", label: "Rejected" }], test: (r: CaseRow, v: string) => (r.decision?.decision ?? r.status) === v }] : []),
        ]}
        columns={[
          { key: "name", label: "Borrower", sort: (r) => r.full_name, cell: (r) => <><strong>{r.full_name ?? "Unnamed borrower"}</strong><span className="sub">{r.document_type ?? "Document"} ending {r.document_last4}</span></> },
          { key: "risk", label: "Risk", num: true, sort: (r) => r.risk_score, cell: (r) => <span className={`pill ${risk(r.risk_score)}`}>{r.risk_score ?? "?"}</span> },
          { key: "flags", label: "Flags", sort: (r) => r.flags.length, cell: (r) => (r.flags.length === 0 ? "None" : <>{r.flags[0]}{r.flags.length > 1 && <span className="sub">and {r.flags.length - 1} more</span>}</>) },
          ...(tab === "decided" ? [{ key: "decision", label: "Decision", sort: (r: CaseRow) => r.decision?.decision ?? r.status, cell: (r: CaseRow) => (r.decision
            ? <>{r.decision.decision === "verified" ? "Verified" : "Rejected"}{r.waiting ? " (sending)" : ""}<span className="sub">{r.decision.reviewer}</span></> : r.status.replace(/_/g, " ")) }] : []),
          { key: "at", label: "Submitted", sort: (r) => r.submitted_at, cell: (r) => fmt(r.submitted_at) },
        ]} />
    </Page>
  );
}

function CaseView({ id }: { id: string }) {
  const [c, setC] = useState<Case | null>(null);
  const [decision, setDecision] = useState<Decision>(null);
  const [err, setErr] = useState("");
  useEffect(() => { openCase(id).then((d) => { setC(d.case); setDecision(d.decision); }).catch((e) => setErr(e.message)); }, [id]);
  if (!c) return <Pending id="reviews" back={BACK} error={err} />;
  const waiting = (c.status === "pending_review" || c.status === "under_review") && !decision;
  return (
    <Page id="reviews" back={BACK} title={c.client.full_name ?? "Unnamed borrower"} about={`${c.document_type ?? "Document"} ${c.document_number ?? ""}`} actions={<span className={`pill ${risk(c.risk_score)}`}>Risk {c.risk_score ?? "unknown"}</span>}>
      {!c.is_latest && <p className="status warn">The borrower has submitted again since this. Deciding records the review but won't change their status.</p>}
      {decision ? (
        <p className="status ok"><strong>{decision.decision === "verified" ? "Verified" : "Rejected"}</strong> by {decision.reviewer} on {fmt(decision.decided_at)}: “{decision.reason}”</p>
      ) : !waiting && <p className="status">This case is {c.status.replace(/_/g, " ")}{c.review_note ? `: ${c.review_note}` : ""}.</p>}

      <Fold title="Documents" note={`Links expire after ${Math.round(c.links_expire_in_s / 60)} minutes. Reopen the case for fresh ones.`}>
        <div className="docs">
          {DOCS.filter(([k]) => k !== "permit" || c.documents.permit).map(([k, label]) => (
            <figure key={k}>
              {c.documents[k] ? <a href={c.documents[k]!} target="_blank" rel="noreferrer noopener"><img src={c.documents[k]!} alt={label} /></a>
                : <div className="muted">Not available</div>}
              <figcaption>{label}</figcaption>
            </figure>
          ))}
        </div>
      </Fold>
      <Fold title="What the checks found" note={c.flags.length > 0 ? `${c.flags.length} flag${c.flags.length === 1 ? "" : "s"}` : "No flags"}>
        <div className="stack">
          {c.flags.length > 0 && <ul className="bullets">{c.flags.map((f) => <li key={f}>{f}</li>)}</ul>}
          <Facts rows={[
            ["Face match", c.face_match_score == null ? "Not run" : `${Number(c.face_match_score).toFixed(0)}%`], ["Name on ID matches", c.name_match_score == null ? "Not run" : `${c.name_match_score}%`],
            ["Machine-readable zone", c.mrz_valid == null ? "Not found" : c.mrz_valid ? "Valid" : <span className="err">Invalid</span>], ["Document expired", c.document_expired == null ? null : c.document_expired ? <span className="err">Yes</span> : "No"],
            ["Nationality", c.nationality], ["Residence", c.residence_status],
          ]} />
          {c.ai?.summary && <p className="hint">AI note: {c.ai.summary}</p>}
        </div>
      </Fold>
      <Fold title="Borrower" open={false} note={c.previous.length > 0 ? `${c.previous.length} earlier attempt${c.previous.length === 1 ? "" : "s"}` : undefined}>
        <Facts rows={[["Born", c.client.date_of_birth ?? "Unknown"], ["Address", [c.client.city, c.client.country].filter(Boolean).join(", ") || "None"], ["Customer since", fmt(c.client.since)],
          ["Earlier attempts", c.previous.length > 0 ? c.previous.map((p) => `${p.status} (${fmt(p.submitted_at)})`).join(", ") : null], ["Account", <a href={`#clients/${c.client_id}`}>Open the borrower</a>]]} />
      </Fold>
      {waiting && <section className="section"><h2>Your decision</h2><DecisionForm id={c.submission_id} onDone={setDecision} /></section>}
    </Page>
  );
}

function DecisionForm({ id, onDone }: { id: string; onDone: (d: Decision) => void }) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState<"" | "verified" | "rejected">("");
  const [err, setErr] = useState("");
  const go = async (d: "verified" | "rejected") => {
    setBusy(d); setErr("");
    try { onDone((await decide(id, d, reason.trim())).decision); } catch (e) { setErr((e as Error).message); setBusy(""); }
  };
  const short = reason.trim().length < MIN_REASON;
  return (
    <div className="confirm" role="group" aria-label="Decision">
      <label htmlFor="kyc-reason">Your reason (recorded and sent with the decision)</label>
      <textarea id="kyc-reason" rows={3} maxLength={2000} value={reason} onChange={(e) => setReason(e.target.value)}
        placeholder="What you checked and why you decided this" />
      <p className="hint">One decision per case; it can't be changed afterwards. The borrower is notified.</p>
      {err && <p className="err" role="alert">{err}</p>}
      <div className="actions">
        <button type="button" className="primary destructive" disabled={!!busy || short} onClick={() => go("rejected")}>
          {busy === "rejected" ? "Saving…" : "Reject"}
        </button>
        <button type="button" className="primary" disabled={!!busy || short} onClick={() => go("verified")}>
          {busy === "verified" ? "Saving…" : "Verify identity"}
        </button>
      </div>
    </div>
  );
}
