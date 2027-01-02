import { useState, type FormEvent } from "react";
import type { Counts, Use } from "../../api/offers";
import { MIN_REASON } from "../../api/_lib/checks";
import { CATEGORY_LIMITS, LOANS, MEDIA_LIMITS, OFFER_LIMITS } from "../../api/_lib/offers";
import ChangeTable from "../shared/ChangeTable";
import { when } from "../shared/Decide";
import History from "../shared/History";
import { useLoad } from "../shared/useLoad";
import List, { optionsFrom } from "../ui/List";
import Page, { Pending, WaitingNote, useTab } from "../ui/Page";
import { go, useParts } from "../ui/route";
import { load, loadUse, orderCategories, remove, removeCategory, save, saveCategory, stop, upload, type Category, type Draft, type Post, type State } from "./api";
import Media from "./Media";
import Photos, { photosOf, withPhotos } from "./Photos";
import OffersReport from "./OffersReport";
import { stillOf } from "./video";
import { changeRows, day, differs, draftOf, fitsWhom, isOn, productOf, statusOf } from "./describe";

const BACK = { href: "#offers", label: "Offers" };
/** The country the borrower app is open in. */
const COUNTRY = "MU";
const DONE: Record<string, string> = { "offer_post.saved": "draft saved", "offer_post.asked": "asked for approval", "offer_post.approved": "approved", "offer_post.rejected": "rejected",
  "offer_post.withdrawn": "withdrawn", "offer_post.stopped": "taken off", "offer_post.deleted": "deleted",
  "offer_category.saved": "category saved", "offer_category.ordered": "order changed", "offer_category.deleted": "category deleted" };

type Run = (fn: () => Promise<State>) => Promise<void>;

/** Marketplace > Offers: what Ficium posts on the app's Offers tab, their categories, and one page to write one. */
export default function OffersPage() {
  const tab = useTab("offers"), parts = useParts();
  const { data: state, setData, error, reload } = useLoad(load);
  const { data: use, error: noUse } = useLoad(() => loadUse());
  if (!state) return <Pending id="offers" error={error} retry={reload} />;
  const editing = parts[1] === "edit" ? state.posts.find((p) => p.id === parts[2]) : undefined;
  if (editing || parts[1] === "new") return <Editor key={editing ? `${editing.id}:${editing.version}` : "new"} post={editing} state={state} onSaved={(s) => { setData(s); go("offers"); }} />;
  const one = parts[1] === "report" ? state.posts.find((p) => p.id === parts[2]) : undefined;
  if (one) return <Page id="offers" back={{ href: "#offers/report", label: "Reporting" }} title={(one.shown ?? one).title} about="How clients respond to this offer. Totals only: nobody is named."><OffersReport state={state} post={one.id} /></Page>;
  return <OffersView state={state} use={use} noUse={!!noUse} tab={tab} onChange={setData} />;
}

export function OffersView({ state, use, noUse, tab, onChange }: { state: State; use: Use | null; noUse: boolean; tab: string; onChange: (s: State) => void }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const run: Run = async (fn) => {
    setBusy(true); setErr("");
    try { onChange(await fn()); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  const label = (p: Draft) => state.categories.find((c) => c.code === p.category)?.label ?? p.category;
  const uses = (p: Post, k: keyof Counts) => use?.posts[p.id]?.[k] ?? 0;

  return (
    <Page id="offers" tab={tab} actions={state.can.change && tab === "list" && <a className="primary" href="#offers/new">New offer</a>}>
      {err && <p className="err" role="alert">{err}</p>}
      {tab === "list" && <div className="stack">
        {state.posts.some((p) => p.waiting_by) && <WaitingNote>Clients see an offer once a second admin approves it.</WaitingNote>}
        {noUse && <p className="hint" role="note">How often each offer is opened and asked for can't be shown right now.</p>}
        <List id="offers" label="Offers" items={state.posts} rowKey={(p) => p.id} empty="No offers yet. Write the first one."
          search={(p) => `${p.title} ${p.text} ${productOf(state, p.product)?.label}`} searchHint="Search titles, text and products"
          filters={[
            { key: "category", label: "Category", options: state.categories.map((c) => ({ value: c.code, label: c.label })), test: (p, v) => p.category === v },
            { key: "status", label: "Status", options: optionsFrom(state.posts, (p) => statusOf(p, state).label), test: (p, v) => statusOf(p, state).label === v },
          ]}
          columns={[
            { key: "title", label: "Offer", sort: (p) => p.title, cell: (p) => <><strong>{p.title}</strong><span className="sub">{productOf(state, p.product)?.label ?? p.product}</span></> },
            { key: "category", label: "Category", sort: label, cell: label },
            { key: "status", label: "Status", sort: (p) => statusOf(p, state).label, cell: (p) => <span className={`pill ${statusOf(p, state).tone}`}>{statusOf(p, state).label}</span> },
            { key: "until", label: "On show", sort: (p) => p.shown?.until, cell: (p) => (p.shown ? `${day(p.shown.from)} to ${day(p.shown.until)}` : "—") },
            ...(use ? [
              ...([["viewed", "Views"], ["opened", "Opened"], ["asked", "Requests"]] as const).map(([key, label]) => ({ key, label, num: true, sort: (p: Post) => uses(p, key), cell: (p: Post) => uses(p, key) })),
            ] : []),
          ]}
          expand={(p) => <Detail p={p} state={state} busy={busy} run={run} />} />
      </div>}
      {tab === "report" && <OffersReport state={state} />}
      {tab === "categories" && <Categories state={state} busy={busy} run={run} />}
      {tab === "history" && <History id="offers-history" items={state.history.map((h) => ({ id: String(h.id), title: h.post?.title ?? h.post?.label ?? "Categories", outcome: DONE[h.action] ?? h.action,
        by: h.actor, when: h.at, reason: h.reason, body: h.post?.text ? <p className="prewrap">{h.post.text}</p> : undefined }))} />}
    </Page>
  );
}

function Detail({ p, state, busy, run }: { p: Post; state: State; busy: boolean; run: Run }) {
  const [stopping, setStopping] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [reason, setReason] = useState("");
  const on = isOn(p), mayStop = on && (state.can.change || state.can.approve);

  return (
    <div className="stack">
      <Media of={p} />
      {p.shown && differs(p) ? <ChangeTable r={{ change: { rows: changeRows(p, state) } }} hint={null} /> : <p className="prewrap">{p.text}</p>}
      <p className="hint">{fitsWhom(productOf(state, p.product), p.amount, p.term)}</p>
      <p className="hint">Written by {p.updated_by}, {when(p.updated_at)}.</p>
      {p.note && <p className="status warn"><strong>Rejected:</strong> {p.note}</p>}
      {p.waiting_by && <WaitingNote id={p.id}>{p.mine ? "You" : p.waiting_by} asked to show this to clients.</WaitingNote>}
      {stopping ? <div className="confirm" role="group" aria-label={`Take off ${p.title}`}>
          <label htmlFor={`why-${p.id}`}>Why take it off? Clients stop seeing it within a minute or two. Requests already made go on.</label>
          <textarea id={`why-${p.id}`} rows={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
          <div className="actions">
            <button type="button" className="ghost" onClick={() => setStopping(false)}>Cancel</button>
            <button type="button" className="primary destructive" disabled={busy || reason.trim().length < MIN_REASON} onClick={() => run(() => stop(p, reason.trim()))}>Take it off</button>
          </div>
        </div>
        : <div className="actions left">
          {state.can.change && <a className="primary" href={`#offers/edit/${p.id}`}>{on || !p.shown ? "Edit" : "Edit or show again"}</a>}
          {p.shown && <a className="ghost" href={`#offers/report/${p.id}`}>Its numbers</a>}
          {mayStop && <button type="button" className="ghost destructive-ghost" onClick={() => setStopping(true)}>Take off</button>}
          {state.can.change && !on && <button type="button" className="ghost destructive-ghost" disabled={busy} onClick={() => (deleting ? run(() => remove(p)) : setDeleting(true))}>{deleting ? "Delete for good?" : "Delete"}</button>}
        </div>}
    </div>
  );
}

function Categories({ state, busy, run }: { state: State; busy: boolean; run: Run }) {
  const codes = state.categories.map((c) => c.code);
  const move = (at: number, by: -1 | 1) => { const x = [...codes]; [x[at], x[at + by]] = [x[at + by]!, x[at]!]; return run(() => orderCategories(x)); };
  return (
    <div className="stack">
      <List id="offer-categories" label="Categories" items={state.categories} rowKey={(c) => `${c.code}:${c.label}`} empty="No categories."
        columns={[
          { key: "label", label: "Category", cell: (c) => <strong>{c.label}</strong> },
          { key: "used", label: "Offers", num: true, cell: (c) => c.used },
        ]}
        expand={state.can.change ? (c) => <div className="stack">
          <CategoryName c={c} busy={busy} run={run} />
          <div className="actions left">
            <button type="button" className="ghost" disabled={busy || c.code === codes[0]} onClick={() => move(codes.indexOf(c.code), -1)}>Move up</button>
            <button type="button" className="ghost" disabled={busy || c.code === codes[codes.length - 1]} onClick={() => move(codes.indexOf(c.code), 1)}>Move down</button>
            {c.used === 0 && <button type="button" className="ghost destructive-ghost" disabled={busy} onClick={() => run(() => removeCategory(c.code))}>Delete</button>}
          </div>
        </div> : undefined} />
      {state.can.change && <section className="panel"><CategoryName key={codes.length} busy={busy} run={run} /></section>}
    </div>
  );
}

/** The name of a category, or of a new one. */
function CategoryName({ c, busy, run }: { c?: Category; busy: boolean; run: Run }) {
  const [label, setLabel] = useState(c?.label ?? "");
  const id = `category-${c?.code ?? "new"}`, name = label.trim();
  return (
    <form className="form" onSubmit={(e) => { e.preventDefault(); void run(() => saveCategory(name, c?.code)); }}>
      <div className="fld"><label htmlFor={id}>{c ? "Name" : "New category"}</label>
        <input id={id} minLength={CATEGORY_LIMITS[0]} maxLength={CATEGORY_LIMITS[1]} value={label} onChange={(e) => setLabel(e.target.value)} />
        <span className="hint">Clients see it within a minute or two, without a second admin.</span></div>
      <div className="actions left"><button type="submit" className={c ? "ghost" : "primary"} disabled={busy || name.length < CATEGORY_LIMITS[0] || name === c?.label}>{c ? "Save name" : "Add"}</button></div>
    </form>
  );
}

const dateBox = (iso?: string | null) => (iso ? new Date(iso).toLocaleDateString("en-CA") : "");
const number = (v: string) => (v === "" ? null : Number(v));

function Editor({ post, state, onSaved }: { post?: Post; state: State; onSaved: (s: State) => void }) {
  // A start that has passed says nothing about the next time.
  const [d, setD] = useState<Partial<Draft>>(() => (post ? { ...draftOf(post), starts_at: post.starts_at && Date.parse(post.starts_at) > Date.now() ? post.starts_at : null } : { days: 14 }));
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
  const product = productOf(state, d.product ?? ""), loan = !!product && LOANS.has(product.productType);
  const set = (x: Partial<Draft>) => setD((was) => ({ ...was, ...x }));
  const pick = (code: string) => {
    const p = productOf(state, code), isLoan = !!p && LOANS.has(p.productType);
    set({ product: code, amount: isLoan ? p.defaultAmount : null, term: isLoan ? p.defaultTerm : null });
  };
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const ask = (e.nativeEvent as SubmitEvent).submitter?.getAttribute("value") === "ask";
    setBusy(ask ? "ask" : "save"); setErr("");
    try { onSaved(await save(d as Draft, post?.country ?? COUNTRY, ask, post)); } catch (x) { setErr((x as Error).message); setBusy(""); }
  };
  const addPhotos = async (files: File[]) => {
    setErr("");
    // One after another, each kept as soon as it is in: a file that fails doesn't lose the others.
    for (const [i, file] of files.entries()) {
      setBusy(`photo ${i + 1} of ${files.length}`);
      try { const image = await upload(file); setD((was) => ({ ...was, ...withPhotos([...photosOf(was), { image }]) })); }
      catch (x) { setErr(`${file.name}: ${(x as Error).message}`); break; }
    }
    setBusy("");
  };
  const addVideo = async (file: File) => {
    setBusy("video"); setErr("");
    try {
      const still = await stillOf(file), video = await upload(file), image = await upload(still);
      // The still goes first; photos that were there stay, after the video.
      setD((was) => ({ ...was, video, ...withPhotos([{ image, alt: was.video ? was.alt ?? "" : "" }, ...photosOf(was).slice(was.video ? 1 : 0)]) }));
    } catch (x) { setErr((x as Error).message); } finally { setBusy(""); }
  };
  const ends = new Date(Math.max(d.starts_at ? Date.parse(d.starts_at) : 0, Date.now()) + (d.days ?? 0) * 86_400_000);

  return (
    <Page id="offers" back={BACK} title={post ? "Edit an offer" : "New offer"}
      about={post && isOn(post) ? "Clients keep seeing the approved one until a second admin approves this. Its days go on from where they started." : "Clients see it once a second admin approves it."}>
      <form className="panel form" onSubmit={submit}>
        {post?.waiting_by && <p className="status warn">This is waiting for approval. Saving takes the request back.</p>}
        <p className="status">Name no bank, give no rate and promise nothing, also in the photos and video. The client asks, and any bank with this product can reply.</p>
        <div className="two">
          <div className="fld"><label htmlFor="o-product">Product it opens</label>
            <select id="o-product" required value={d.product ?? ""} onChange={(e) => pick(e.target.value)}>
              <option value="" disabled>Choose</option>
              {state.products.filter((p) => p.active || p.code === d.product).map((p) => <option key={p.code} value={p.code}>{p.label}{p.active ? "" : " (switched off)"}</option>)}
            </select></div>
          <div className="fld"><label htmlFor="o-category">Category</label>
            <select id="o-category" required value={d.category ?? ""} onChange={(e) => set({ category: e.target.value })}>
              <option value="" disabled>Choose</option>
              {state.categories.map((c) => <option key={c.code} value={c.code}>{c.label}</option>)}
            </select></div>
        </div>
        <div className="fld"><label htmlFor="o-title">Title</label>
          <input id="o-title" required minLength={OFFER_LIMITS.title[0]} maxLength={OFFER_LIMITS.title[1]} value={d.title ?? ""} onChange={(e) => set({ title: e.target.value })} />
          <span className="hint">{(d.title ?? "").length}/{OFFER_LIMITS.title[1]}</span></div>
        <div className="fld"><label htmlFor="o-text">Text</label>
          <textarea id="o-text" required rows={4} minLength={OFFER_LIMITS.text[0]} maxLength={OFFER_LIMITS.text[1]} value={d.text ?? ""} onChange={(e) => set({ text: e.target.value })} />
          <span className="hint">{(d.text ?? "").length}/{OFFER_LIMITS.text[1]}</span></div>

        {loan && <>
          <h2>Example</h2>
          <div className="two">
            <div className="fld"><label htmlFor="o-amount">Amount (MUR)</label>
              <input id="o-amount" type="number" required min={product.minAmount} max={product.maxAmount} value={d.amount ?? ""} onChange={(e) => set({ amount: number(e.target.value) })} /></div>
            <div className="fld"><label htmlFor="o-term">Months</label>
              <input id="o-term" type="number" required min={product.minTerm} max={product.maxTerm} value={d.term ?? ""} onChange={(e) => set({ term: number(e.target.value) })} /></div>
          </div>
          <p className="hint">{fitsWhom(product, d.amount, d.term) ?? "The app compares it with each client's pay. They can change both when they ask."}</p>
        </>}

        <h2>Photos and video (optional)</h2>
        <div className="two">
          <div className="fld"><label htmlFor="o-image">Add photos</label>
            <input id="o-image" type="file" multiple accept="image/jpeg,image/png,image/webp" disabled={!!busy} onChange={(e) => { const files = [...(e.target.files ?? [])]; e.target.value = ""; void addPhotos(files); }} />
            <span className="hint">{busy.startsWith("photo") ? `Uploading ${busy}…` : "As many as you like: clients swipe through them. JPEG, PNG or WebP, up to 2 MB each, shown 4:3."}</span></div>
          <div className="fld"><label htmlFor="o-video">{d.video ? "Replace the video" : "Add a video"}</label>
            <input id="o-video" type="file" accept="video/mp4" disabled={!!busy} onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ""; if (file) void addVideo(file); }} />
            <span className="hint">{busy === "video" ? "Uploading…" : `One, shown first. MP4 (H.264), up to ${MEDIA_LIMITS.videoSeconds} seconds and 20 MB. Square is best. It starts without sound, so put the words on the screen too.`}</span></div>
        </div>
        {d.image && <>
          <Media of={d as Draft} />
          <Photos of={d} set={set} />
          {d.video && <div className="actions left"><button type="button" className="ghost" onClick={() => set({ video: null, ...withPhotos(photosOf(d).slice(1)) })}>Remove the video</button></div>}
        </>}

        <h2>When</h2>
        <div className="two">
          <div className="fld"><label htmlFor="o-days">Days on show</label>
            <input id="o-days" type="number" required min={OFFER_LIMITS.days[0]} max={OFFER_LIMITS.days[1]} value={d.days ?? ""} onChange={(e) => set({ days: number(e.target.value) ?? undefined })} />
            <span className="hint">1 to {OFFER_LIMITS.days[1]}. {d.days && !(post && isOn(post)) ? `Until ${day(ends.toISOString())}${d.starts_at ? "" : ", if approved today"}.` : ""}</span></div>
          <div className="fld"><label htmlFor="o-from">First day (optional)</label>
            <input id="o-from" type="date" min={dateBox(new Date().toISOString())} value={dateBox(d.starts_at)} onChange={(e) => set({ starts_at: e.target.value ? new Date(`${e.target.value}T00:00:00`).toISOString() : null })} />
            <span className="hint">Left empty: as soon as it is approved.</span></div>
        </div>

        {err && <p className="err" role="alert">{err}</p>}
        <div className="actions">
          <a className="ghost" href="#offers">Cancel</a>
          <button type="submit" value="save" className="ghost" disabled={!!busy}>{busy === "save" ? "Saving…" : "Save draft"}</button>
          <button type="submit" value="ask" className="primary" disabled={!!busy}>{busy === "ask" ? "Asking…" : "Save and ask for approval"}</button>
        </div>
      </form>
    </Page>
  );
}
