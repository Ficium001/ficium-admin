/** A change to a setting that a second admin has to approve. */
import { useState } from "react";
import { MIN_REASON } from "../../api/_lib/checks";
import { decide, type Request, type Setting, type State, type Value } from "./api";

/** When providers see a client's item (Client information). */
export const STAGE_LABEL: Record<string, string> = {
  accepted: "After the client accepts", bid: "Once the bank has bid", posted: "As soon as it is posted",
};
export const fmt = (iso: string) => new Date(iso).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" });
export const show = (s: Pick<Setting, "type" | "unit">, v: Value) =>
  s.type === "boolean" ? (v ? "On" : "Off")
  : s.type === "string_list" ? (v as string[]).join(", ")
  : STAGE_LABEL[String(v)] && s.type === "string" ? STAGE_LABEL[String(v)]!
  : `${v}${s.unit ? ` ${s.unit}` : ""}`;

export function Waiting({ setting: s, req, canApprove, onDone }: {
  setting: Setting; req: Request; canApprove: boolean; onDone: (s: State) => void;
}) {
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const act = async (op: "approve" | "reject" | "withdraw") => {
    setBusy(true); setError("");
    try { onDone(await decide(op, req, note.trim() || undefined)); }
    catch (e) { setError(e instanceof Error ? e.message : "Could not save"); }
    finally { setBusy(false); }
  };
  return (
    <div className="confirm">
      <p className="consequence">{req.mine ? "You asked" : `${req.maker} asked`} to change this to{" "}
        <strong>{show(s, req.new_value)}</strong>: “{req.reason}”. It stays at {show(s, s.value)} until a different admin approves
        (expires {fmt(req.expires_at)}).</p>
      {error && <p className="fatal" role="alert">{error}</p>}
      {req.mine ? (
        <div className="actions"><button onClick={() => act("withdraw")} disabled={busy}>Withdraw</button></div>
      ) : canApprove ? (
        <>
          <label>Note (needed to reject)<textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} /></label>
          <div className="actions">
            <button onClick={() => act("reject")} disabled={busy || note.trim().length < MIN_REASON}>Reject</button>
            <button className="primary" onClick={() => act("approve")} disabled={busy}>Approve</button>
          </div>
        </>
      ) : <p className="muted">Waiting for an admin who can approve settings changes.</p>}
    </div>
  );
}
