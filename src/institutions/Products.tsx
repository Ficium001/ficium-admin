import { useEffect, useState } from "react";
import { WaitingNote } from "../ui/Page";
import { ask, loadProducts, type BankProduct, type Institution } from "./api";

const GROUPS: { title: string; has: (p: BankProduct) => boolean }[] = [
  { title: "Loans and cards", has: (p) => p.pricing !== "pays_customer" },
  { title: "Savings and investments", has: (p) => p.pricing === "pays_customer" },
];
const names = (l: BankProduct[]) => l.map((p) => p.label).join(", ");

/**
 * The products a bank may bid on (portal-api institution.products). Tick or untick any
 * number, then send them as one request: one approval sets up a new bank.
 */
export default function Products({ inst, waiting, onDone }: { inst: Institution; waiting: boolean; onDone: () => void }) {
  const [items, setItems] = useState<BankProduct[] | null>(null);
  const [picked, setPicked] = useState<Record<string, boolean>>({});
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  // Reads again when a request is sent, approved or withdrawn.
  useEffect(() => {
    let live = true;
    loadProducts(inst.institution_id)
      .then((x) => { if (live) { setItems(x); setErr(""); } })
      .catch((e) => { if (live) setErr(e.message); });
    return () => { live = false; };
  }, [inst.institution_id, waiting]);

  const all = items ?? [];
  const want = (p: BankProduct) => picked[p.code] ?? p.enabled;
  const on = all.filter((p) => want(p) && !p.enabled), off = all.filter((p) => !want(p) && p.enabled);
  const changed = on.length + off.length > 0;
  const offers = off.reduce((n, p) => n + Number(p.live_offers), 0);
  const set = (list: BankProduct[], v: boolean) => setPicked((x) => ({ ...x, ...Object.fromEntries(list.filter((p) => p.active || !v).map((p) => [p.code, v])) }));

  return (
    <form className="confirm" onSubmit={async (e) => {
      e.preventDefault(); setBusy(true); setErr("");
      try {
        await ask({ op: "institution.set_products", institution_id: inst.institution_id, institution_name: inst.name,
          enable: on.map((p) => p.code), disable: off.map((p) => p.code), reason: reason.trim() });
        setPicked({}); setReason(""); onDone();
      } catch (x) { setErr((x as Error).message); }
      setBusy(false);
    }}>
      <p className="muted">What {inst.name} may bid on. It sets its own rate, amount and term limits in its portal.
        {items && ` ${all.filter((p) => p.enabled).length} of ${all.length} on.`}</p>
      {!items && !err && <p className="muted">Loading products…</p>}
      {items && all.every((p) => !p.enabled) && <p className="consequence">No products are on, so {inst.name} can't bid on anything yet.</p>}
      {waiting && <WaitingNote>A product change for this bank is waiting for a second admin.</WaitingNote>}
      {items && GROUPS.map(({ title, has }) => {
        const list = all.filter(has);
        if (list.length === 0) return null;
        const full = list.every(want);
        return (
          <fieldset key={title} className="products" aria-label={title} disabled={waiting || busy}>
            <div className="head">
              <h3>{title}</h3>
              {!waiting && <button type="button" className="ghost" aria-label={`${full ? "Clear all" : "Select all"}: ${title}`}
                onClick={() => set(list, !full)}>{full ? "Clear all" : "Select all"}</button>}
            </div>
            <ul>{list.map((p) => (
              <li key={p.code} className={want(p) !== p.enabled ? "changed" : undefined}>
                <label>
                  <input type="checkbox" checked={want(p)} disabled={!p.active && !p.enabled} onChange={(e) => set([p], e.target.checked)} />
                  <span>{p.label}
                    <small>{want(p) !== p.enabled ? (p.enabled ? "Will be switched off" : "Will be switched on")
                      : [!p.active && "No longer offered", p.enabled ? "On" : "Off",
                        Number(p.live_offers) > 0 && `${p.live_offers} live offer${Number(p.live_offers) === 1 ? "" : "s"}`].filter(Boolean).join(" · ")}</small>
                  </span>
                </label>
              </li>
            ))}</ul>
          </fieldset>
        );
      })}
      {changed && !waiting && <>
        <div className="consequence">
          {on.length > 0 && <p><b>Switch on:</b> {names(on)}</p>}
          {off.length > 0 && <p><b>Switch off:</b> {names(off)}. {offers > 0
            ? `Its ${offers} live offer${offers === 1 ? " stays" : "s stay"} open to clients, but can't be improved.`
            : "It can't make new offers on these."}</p>}
        </div>
        <label htmlFor="p-reason">Why?</label>
        <textarea id="p-reason" rows={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
        <p className="hint">At least 10 characters. A second admin must approve this before it takes effect.</p>
      </>}
      {err && <p className="err" role="alert">{err}</p>}
      {changed && !waiting && <div className="actions">
        <button type="button" className="ghost" disabled={busy} onClick={() => { setPicked({}); setReason(""); }}>Cancel</button>
        <button type="submit" className="primary" disabled={busy || reason.trim().length < 10}>{busy ? "Sending…" : "Send for approval"}</button>
      </div>}
    </form>
  );
}
