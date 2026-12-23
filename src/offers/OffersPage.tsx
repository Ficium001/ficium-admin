import { useEffect, useState } from "react";
import History from "../shared/History";
import { useLoad } from "../shared/useLoad";
import List, { optionsFrom } from "../ui/List";
import Page, { Fold, Pending } from "../ui/Page";
import { go, useParts } from "../ui/route";
import { CATEGORIES, PRODUCT_TYPES, LIMITS, MIN_REASON, VERIFY_DAYS, type OfferInput } from "../../api/_lib/offers";
import {
  listOffers, offerHistory, saveOffer, approveOffer, publishOffer, withdrawOffer, reverifyOffer, uploadImage,
  type Offer, type Change, type FieldChange, type SinceApproval,
} from "./api";

const fmt = (iso: string | null) => (iso ? new Date(iso).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" }) : "—");
const day = (iso: string | null) => (iso ? iso.slice(0, 10) : "");
const toIso = (d: string) => (d ? new Date(`${d}T23:59:59`).toISOString() : "");
const today = () => new Date().toISOString().slice(0, 10);

function statusOf(o: Offer): { label: string; tone: "ok" | "warn" | "muted" | "danger" } {
  if (o.status === "published") return o.is_live ? { label: "Live", tone: "ok" } : { label: "Published, not live", tone: "danger" };
  if (o.status === "approved") return { label: "Approved, not published", tone: "warn" };
  if (o.status === "withdrawn") return { label: "Withdrawn", tone: "muted" };
  return { label: "Draft", tone: "muted" };
}

const EMPTY: OfferInput = {
  institution_name: "", category: "borrow", product_type: "leasing", caption: "", headline: "", terms: "",
  image_tag: null, image_url: null, image_alt: null, is_launch: false, launch_window_ends: null,
  expires_at: "", source_url: null, consent_ref: null, verified_at: null,
};

const nameOf = (o: Offer) => PRODUCT_TYPES.find((p) => p.value === o.product_type)?.label ?? o.product_type;
const BACK = { href: "#offers", label: "Offers" };

/** Offers: the list, and one page per offer to edit, approve and publish it. */
export default function OffersPage() {
  const asked = useParts()[1];
  const { data, error, reload } = useLoad(listOffers);
  if (!data) return <Pending id="offers" back={asked ? BACK : undefined} error={error} retry={reload} />;
  if (asked) {
    const offer = data.offers.find((o) => o.id === asked) ?? null;
    if (!offer && asked !== "new") return <Page id="offers" back={BACK} title="Offer not found"><p className="empty-box">It may have been removed. Go back to the list.</p></Page>;
    return <Editor key={offer ? `${offer.id}:${offer.version}` : "new"} offer={offer} onChanged={async (id) => { await reload(); go(`offers/${id}`); }} />;
  }
  return (
    <Page id="offers" about={`Shown in the borrower app once approved and published. A live offer drops out when it expires, or ${VERIFY_DAYS} days after its rates were last verified.`}
      actions={<a className="primary" href="#offers/new">New offer</a>}>
      <List id="offers" label="Offers" items={data.offers} rowKey={(o) => o.id} href={(o) => `#offers/${o.id}`} empty="No offers yet. Create a draft to start." initialSort={{ key: "updated", dir: "desc" }}
        search={(o) => [o.institution_name, nameOf(o), o.headline, o.terms, o.updated_by].join(" ")} searchHint="Search by provider, product or terms"
        filters={[
          { key: "status", label: "Status", options: optionsFrom(data.offers, (o) => statusOf(o).label), test: (o, v) => statusOf(o).label === v },
          { key: "category", label: "Category", options: CATEGORIES.map((c) => ({ value: c, label: c[0]!.toUpperCase() + c.slice(1) })), test: (o, v) => o.category === v },
        ]}
        columns={[
          { key: "name", label: "Offer", sort: (o) => o.institution_name, cell: (o) => <><strong>{o.institution_name}</strong><span className="sub">{nameOf(o)}</span></> },
          { key: "headline", label: "Headline", cell: (o) => <>{o.headline}<span className="sub">{o.terms}</span></> },
          { key: "status", label: "Status", sort: (o) => statusOf(o).label, cell: (o) => <span className={`pill ${statusOf(o).tone}`}>{statusOf(o).label}</span> },
          { key: "until", label: "Live until", sort: (o) => (o.status === "published" ? o.live_until : null), cell: (o) => (o.status === "published" ? fmt(o.live_until) : "—") },
          { key: "updated", label: "Updated", sort: (o) => o.updated_at, cell: (o) => <>{fmt(o.updated_at)}<span className="sub">{o.updated_by}</span></> },
        ]} />
    </Page>
  );
}

function Editor({ offer, onChanged }: { offer: Offer | null; onChanged: (id: string) => Promise<void> }) {
  const [f, setF] = useState<OfferInput>(offer ? { ...offer } : EMPTY);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [uploading, setUploading] = useState(false);
  const [history, setHistory] = useState<Change[]>([]);
  const [since, setSince] = useState<SinceApproval | null>(null);
  const set = <K extends keyof OfferInput>(k: K, v: OfferInput[K]) => setF((x) => ({ ...x, [k]: v }));
  const products = PRODUCT_TYPES.filter((p) => p.category === f.category);
  // Approve/publish act on the SAVED offer. Unsaved edits are invisible to them, which
  // produced confusing "image is required" errors when the image was added but not saved.
  const dirty = !!offer && (Object.keys(EMPTY) as (keyof OfferInput)[]).some((k) => (f[k] ?? null) !== (offer[k] ?? null));

  useEffect(() => { if (offer) offerHistory(offer.id).then((r) => { setHistory(r.history); setSince(r.changes); }).catch(() => { setHistory([]); setSince(null); }); }, [offer]);

  const run = async (fn: () => Promise<{ offer: Offer }>) => {
    setBusy(true); setErr("");
    try { const r = await fn(); await onChanged(r.offer.id); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    setUploading(true); setErr("");
    try { const r = await uploadImage(file); set("image_url", r.url); } catch (e) { setErr((e as Error).message); } finally { setUploading(false); }
  };

  const field = (k: keyof typeof LIMITS, label: string, area = false) => (
    <div className="fld">
      <label htmlFor={`f-${k}`}>{label}</label>
      {area
        ? <textarea id={`f-${k}`} rows={3} maxLength={LIMITS[k][1]} value={(f[k] as string | null) ?? ""} onChange={(e) => set(k, e.target.value)} />
        : <input id={`f-${k}`} maxLength={LIMITS[k][1]} value={(f[k] as string | null) ?? ""} onChange={(e) => set(k, e.target.value)} />}
      <span className="hint">{((f[k] as string | null) ?? "").length}/{LIMITS[k][1]}</span>
    </div>
  );

  const status = offer ? statusOf(offer) : null;

  return (
    <Page id="offers" back={BACK} title={offer ? `${offer.institution_name}: ${nameOf(offer)}` : "New offer"}
      about={offer && <>Version {offer.version}, created by {offer.created_by}{offer.approved_by && <>, approved by {offer.approved_by}{offer.self_approved && <strong> (self-approved)</strong>}</>}</>}
      actions={status && <span className={`pill ${status.tone}`}>{status.label}</span>}>
      {offer?.status === "published" && <p className="status warn">Saving changes sends this offer back to draft. The current version stays live until you approve and publish again, or withdraw it.</p>}

      <form className="panel form" onSubmit={(e) => { e.preventDefault(); run(() => saveOffer(f, offer?.id, offer?.version)); }}>
        <h2>Offer</h2>
        {field("institution_name", "Provider name")}
        <div className="two">
          <div className="fld">
            <label htmlFor="f-category">Category</label>
            <select id="f-category" value={f.category} onChange={(e) => {
              const c = e.target.value as OfferInput["category"];
              setF((x) => ({ ...x, category: c, product_type: PRODUCT_TYPES.find((p) => p.category === c)!.value }));
            }}>{CATEGORIES.map((c) => <option key={c} value={c}>{c[0]!.toUpperCase() + c.slice(1)}</option>)}</select>
          </div>
          <div className="fld">
            <label htmlFor="f-product">Product</label>
            <select id="f-product" value={f.product_type} onChange={(e) => set("product_type", e.target.value)}>
              {products.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
            </select>
          </div>
        </div>
        {field("caption", "Caption (the post text)", true)}
        {field("headline", "Headline (e.g. From 6.25% p.a.)")}
        {field("terms", "Key terms (e.g. MUR 200k–2M · up to 7 years)")}

        <h2>Image</h2>
        <p className="hint">JPEG, PNG or WebP, 2 MB max, 4:3. No rates or text inside the image — rates live in the headline so they can be verified.</p>
        <div className="fld">
          <label htmlFor="f-image">Upload image</label>
          <input id="f-image" type="file" accept="image/jpeg,image/png,image/webp" disabled={uploading} onChange={(e) => onFile(e.target.files?.[0])} />
          {uploading && <span className="hint">Uploading…</span>}
        </div>
        {f.image_url && <img className="preview" src={f.image_url} alt={f.image_alt ?? "Offer image preview"} />}
        {field("image_alt", "Image description (for screen readers)")}
        {field("image_tag", "Image tag (optional, e.g. New vehicles only)")}

        <h2>Dates and launch</h2>
        <div className="two">
          <div className="fld">
            <label htmlFor="f-exp">Offer ends</label>
            <input id="f-exp" type="date" min={today()} value={day(f.expires_at)} onChange={(e) => set("expires_at", toIso(e.target.value))} />
          </div>
          <div className="fld">
            <label htmlFor="f-ver">Rates verified with provider on</label>
            <input id="f-ver" type="date" max={today()} value={day(f.verified_at)} onChange={(e) => set("verified_at", e.target.value ? new Date(`${e.target.value}T12:00:00`).toISOString() : null)} />
          </div>
        </div>
        <label className="check"><input type="checkbox" checked={f.is_launch} onChange={(e) => set("is_launch", e.target.checked)} /> New product launch (shows a “New” badge; only this provider handles requests during the window)</label>
        {f.is_launch && <div className="fld">
          <label htmlFor="f-lw">Launch window ends</label>
          <input id="f-lw" type="date" min={today()} max={day(f.expires_at) || undefined} value={day(f.launch_window_ends)} onChange={(e) => set("launch_window_ends", toIso(e.target.value) || null)} />
        </div>}

        <h2>Evidence</h2>
        <div className="fld">
          <label htmlFor="f-src">Source link (provider’s page or rate sheet)</label>
          <input id="f-src" type="url" placeholder="https://" value={f.source_url ?? ""} onChange={(e) => set("source_url", e.target.value || null)} />
        </div>
        <div className="fld">
          <label htmlFor="f-consent">Provider consent reference (e.g. email date and sender)</label>
          <input id="f-consent" value={f.consent_ref ?? ""} onChange={(e) => set("consent_ref", e.target.value || null)} />
        </div>

        {err && <p className="err" role="alert">{err}</p>}
        <div className="actions">
          <a className="ghost" href="#offers">Cancel</a>
          <button type="submit" className="primary" disabled={busy || uploading || offer?.status === "withdrawn"}>{busy ? "Saving…" : offer ? "Save changes" : "Create draft"}</button>
        </div>
      </form>

      {offer && <Workflow offer={offer} busy={busy} dirty={dirty} run={run} since={since} />}

      {offer && <Fold title="Change history" open={false} note={`${history.length} change${history.length === 1 ? "" : "s"}`}>
        <History id={`offer-history-${offer.id}`} label="Change history" empty="No changes recorded." items={history.map((h) => ({
          id: String(h.id), title: h.action, outcome: "done", by: h.actor, when: h.changed_at, reason: h.reason, body: h.changes && h.changes.length > 0 ? <FieldChanges rows={h.changes} /> : undefined }))} />
      </Fold>}
    </Page>
  );
}

function Workflow({ offer, busy, dirty, run, since }: { offer: Offer; busy: boolean; dirty: boolean; run: (fn: () => Promise<{ offer: Offer }>) => Promise<void>; since: SinceApproval | null }) {
  const [reason, setReason] = useState("");
  const [verified, setVerified] = useState(today());
  const ok = reason.trim().length >= MIN_REASON;
  const reasonBox = (label: string, ph: string) => (
    <div className="fld">
      <label htmlFor="w-reason">{label}</label>
      <textarea id="w-reason" rows={2} maxLength={500} value={reason} placeholder={ph} onChange={(e) => setReason(e.target.value)} />
      <span className="hint">{ok ? "Saved in the change history with your name." : `At least ${MIN_REASON} characters.`}</span>
    </div>
  );

  return (
    <section className="panel form">
      <h2>Review and publish</h2>
      {offer.status === "draft" && <>
        <p className="hint">Approval checks the image, source link, consent reference, expiry, and that rates were verified in the last {VERIFY_DAYS} days.</p>
        <SinceApprovalTable since={since} />
        {reasonBox("What did you check?", "e.g. Rates and terms match the provider's sheet dated 21 Oct")}
        {dirty && <p className="status warn" role="status">You have unsaved changes. Choose “Save changes” above first — approval checks the saved offer.</p>}
        <div className="actions"><button className="primary" disabled={!ok || busy || dirty} onClick={() => run(() => approveOffer(offer.id, offer.version, reason.trim()))}>Approve</button></div>
      </>}
      {offer.status === "approved" && <>
        <p className="hint">Publishing makes this offer visible to every signed-in borrower.</p>
        <div className="actions"><button className="primary" disabled={busy || dirty} onClick={() => run(() => publishOffer(offer.id, offer.version))}>Publish to borrowers</button></div>
      </>}
      {offer.status === "published" && <>
        <div className="fld">
          <label htmlFor="w-ver">Rates re-verified with provider on</label>
          <input id="w-ver" type="date" max={today()} value={verified} onChange={(e) => setVerified(e.target.value)} />
        </div>
        {reasonBox("Reason", "e.g. Provider confirmed rates unchanged by email")}
        <div className="actions">
          <button className="ghost destructive-ghost" disabled={!ok || busy} onClick={() => run(() => withdrawOffer(offer.id, offer.version, reason.trim()))}>Withdraw now</button>
          <button className="primary" disabled={!ok || busy} onClick={() => run(() => reverifyOffer(offer.id, offer.version, new Date(`${verified}T12:00:00`).toISOString(), reason.trim()))}>Record re-verification</button>
        </div>
      </>}
      {offer.status === "withdrawn" && <p className="muted">Withdrawn {fmt(offer.withdrawn_at)} by {offer.withdrawn_by}. Withdrawn offers stay withdrawn; create a new offer to list it again.</p>}
    </section>
  );
}

const shown = (v: string | null) => (v == null || v === "" ? "—" : /^\d{4}-\d{2}-\d{2}T/.test(v) ? new Date(v).toLocaleDateString("en-GB", { dateStyle: "medium" }) : v);

function FieldChanges({ rows, now = false }: { rows: FieldChange[]; now?: boolean }) {
  return (
    <div className="change">
      <table>
        <thead><tr><th scope="col">Field</th><th scope="col">{now ? "Last approved" : "Before"}</th><th scope="col">{now ? "Now (to approve)" : "After"}</th></tr></thead>
        <tbody>{rows.map((r) => (
          <tr key={r.field} className="changed"><th scope="row">{r.field}</th><td>{shown(r.before)}</td><td><strong>{shown(r.after)}</strong></td></tr>
        ))}</tbody>
      </table>
    </div>
  );
}

/** Above Approve: exactly what differs from the version that was last approved. */
function SinceApprovalTable({ since }: { since: SinceApproval | null }) {
  if (!since) return <p className="consequence" role="note">Couldn't load what changed. Read every field above before approving.</p>;
  if (since.since === "new") return <p className="hint">New offer, never approved: every field above is what borrowers will see. Read them all.</p>;
  return (
    <>
      <p className="hint">Changed since {since.last_approved_by ?? "someone"} approved it{since.last_approved_at ? ` on ${new Date(since.last_approved_at).toLocaleDateString("en-GB", { dateStyle: "medium" })}` : ""}:</p>
      {since.rows.length === 0 ? <p className="muted">No field changed.</p> : <FieldChanges rows={since.rows} now />}
    </>
  );
}
