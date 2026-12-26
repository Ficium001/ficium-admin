/**
 * Upload a bank's document on its behalf (e.g. it arrived by email). The file goes straight
 * to storage; the document is then the bank's, pending review by someone else: the person
 * who uploads it can never approve it.
 */
import { useEffect, useState } from "react";
import { loadDocTypes, uploadForBank, MAX_UPLOAD_BYTES, UPLOAD_TYPES, type DocType } from "./api";

const isoDate = (d: Date) => d.toISOString().slice(0, 10);

export default function StaffUpload({ institutionId, institutionType, bankName, onDone }:
  { institutionId: string; institutionType: string; bankName: string; onDone: (msg: string) => void }) {
  const [open, setOpen] = useState(false);
  const [all, setAll] = useState<DocType[] | null>(null);
  const types = all?.filter((t) => !t.retired_at && (!t.applies_to || t.applies_to.includes(institutionType)));
  const [typeId, setTypeId] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [expiry, setExpiry] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  useEffect(() => {
    if (open && !all) loadDocTypes().then((v) => setAll(v.doc_types)).catch((e) => setErr(e.message));
  }, [open, all]);

  if (!open) return <div className="actions left"><button className="ghost" onClick={() => setOpen(true)}>Upload a document for this bank</button></div>;
  const fileProblem = file && (!(UPLOAD_TYPES as readonly string[]).includes(file.type) ? "Upload a PDF, PNG or JPEG file"
    : file.size > MAX_UPLOAD_BYTES ? "The file is larger than 10 MB" : null);
  return (
    <form className="confirm" onSubmit={async (e) => {
      e.preventDefault(); if (!file || !typeId || fileProblem) return; setBusy(true); setErr("");
      try {
        await uploadForBank(institutionId, typeId, file, expiry);
        onDone(`Uploaded ${file.name} for ${bankName}. Someone else must review it.`);
        setOpen(false); setFile(null); setTypeId(""); setExpiry(""); setBusy(false);
      } catch (x) { setErr((x as Error).message); setBusy(false); }
    }}>
      <p className="consequence">It becomes {bankName}'s document for that type, waiting for review. You cannot approve a document you uploaded.</p>
      <label htmlFor={`ut-${institutionId}`}>Document</label>
      <select id={`ut-${institutionId}`} value={typeId} onChange={(e) => setTypeId(e.target.value)}>
        <option value="">{types ? "Choose…" : "Loading…"}</option>
        {types?.map((t) => <option key={t.id} value={t.id}>{t.label}{t.is_mandatory ? "" : " (optional)"}</option>)}
      </select>
      <label htmlFor={`uf-${institutionId}`}>File (PDF, PNG or JPEG, up to 10 MB)</label>
      <input id={`uf-${institutionId}`} type="file" accept=".pdf,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg"
        onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
      {fileProblem && <p className="err">{fileProblem}</p>}
      <label htmlFor={`ue-${institutionId}`}>Expires (optional)</label>
      <input id={`ue-${institutionId}`} type="date" min={isoDate(new Date())} value={expiry} onChange={(e) => setExpiry(e.target.value)} />
      {err && <p className="err" role="alert">{err}</p>}
      <div className="actions">
        <button type="button" className="ghost" disabled={busy} onClick={() => setOpen(false)}>Cancel</button>
        <button type="submit" className="primary" disabled={busy || !file || !typeId || !!fileProblem}>{busy ? "Uploading…" : "Upload"}</button>
      </div>
    </form>
  );
}
