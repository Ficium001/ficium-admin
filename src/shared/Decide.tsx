/**
 * Deciding a request a colleague made: why they asked, what changes, and approve or reject.
 * The one place for it on the console. You never decide your own request; you can withdraw it.
 */
import { useState, type ReactNode } from "react";
import { MIN_REASON } from "../../api/_lib/checks";
import { Facts } from "../ui/Page";

export type Approval = {
  id: string; area: string; page: string; title: string; maker: string; mine: boolean;
  /** False when this admin may not decide it (no permission, or it is about them). */
  can: boolean; blocked?: string;
  reason: string; created_at: string; expires_at?: string | null;
  /** What changes, and what follows from approving. */
  body?: ReactNode; consequence?: ReactNode; approveLabel?: string; grave?: boolean;
  /** Resolves to what to tell the person who approved, when there is more to say than "Approved". */
  approve: (note: string) => Promise<string | void>;
  reject: (note: string) => Promise<unknown>;
  withdraw: () => Promise<unknown>;
};

export const when = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" }) : "—");

export default function Decide({ a, onDone }: { a: Approval; onDone: (msg: string) => void }) {
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState<"" | "approve" | "reject" | "withdraw">("");
  const [err, setErr] = useState("");
  const run = async (what: "approve" | "reject" | "withdraw", fn: () => Promise<unknown>, said: string) => {
    setBusy(what); setErr("");
    try { const r = await fn(); onDone(typeof r === "string" && r ? r : said); } catch (e) { setErr((e as Error).message); setBusy(""); }
  };
  const decides = a.can && !a.mine;
  const n = note.trim();
  return (
    <div className={`confirm${a.grave ? " grave" : ""}`} role="group" aria-label={a.title}>
      <Facts rows={[["Reason given", `“${a.reason}”`], ["Asked by", a.mine ? "You" : a.maker], ["Asked on", when(a.created_at)], ["Expires", a.expires_at ? when(a.expires_at) : null]]} />
      {a.body}
      {a.consequence && <div className="consequence">{a.consequence}</div>}
      {decides ? <>
        <label htmlFor={`n-${a.id}`}>Note (required to reject)</label>
        <textarea id={`n-${a.id}`} rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
      </> : <p className="hint">{a.mine ? "You asked for this, so someone else must approve it." : a.blocked ?? "Only an admin with approval rights who didn't ask can decide."}</p>}
      {err && <p className="err" role="alert">{err}</p>}
      <div className="actions">
        {a.mine && <button type="button" className="ghost" disabled={!!busy} onClick={() => run("withdraw", a.withdraw, `Withdrawn: ${a.title}.`)}>{busy === "withdraw" ? "Withdrawing…" : "Withdraw request"}</button>}
        {decides && <>
          <button type="button" className="ghost" disabled={!!busy || n.length < MIN_REASON} onClick={() => run("reject", () => a.reject(n), `Rejected: ${a.title}.`)}>{busy === "reject" ? "Rejecting…" : "Reject"}</button>
          <button type="button" className={a.grave ? "primary destructive" : "primary"} disabled={!!busy} onClick={() => run("approve", () => a.approve(n), `Approved: ${a.title}.`)}>{busy === "approve" ? "Working…" : a.approveLabel ?? "Approve"}</button>
        </>}
      </div>
    </div>
  );
}
