/** The photos of an offer in the editor: each with its words, its place, and a way out. Any number of them. */
import type { Draft } from "./api";
import { OFFER_LIMITS, type Photo } from "../../api/_lib/offers";

type Held = Pick<Draft, "image" | "video" | "alt" | "more">;
/** All of them in one list; the first is the one that stands for the offer. */
export const photosOf = (d: Partial<Held>): Photo[] => (d.image ? [{ image: d.image, alt: d.alt ?? "" }, ...(d.more ?? [])] : []);
export const withPhotos = (list: Photo[]): Partial<Held> => ({ image: list[0]?.image ?? null, alt: list[0]?.alt ?? null, more: list.length > 1 ? list.slice(1) : null, ...(list.length === 0 && { video: null }) });

export default function Photos({ of: d, set }: { of: Partial<Held>; set: (x: Partial<Held>) => void }) {
  const list = photosOf(d), put = (next: Photo[]) => set(withPhotos(next));
  const move = (i: number, to: number) => { const next = [...list]; next.splice(to, 0, ...next.splice(i, 1)); put(next); };
  const what = (i: number) => (i > 0 ? `Photo ${i + 1}` : d.video ? "Shown until the video plays" : "First photo");
  return (
    <ol className="photos">
      {list.map((p, i) => (
        <li key={p.image}>
          <img src={p.image} alt="" />
          <div className="fld"><label htmlFor={`o-alt-${i}`}>{what(i)}: what it shows{i > 0 && " (optional)"}</label>
            <input id={`o-alt-${i}`} required={i === 0} minLength={i === 0 ? OFFER_LIMITS.alt[0] : undefined} maxLength={OFFER_LIMITS.alt[1]} value={p.alt ?? ""}
              onChange={(e) => put(list.map((x, n) => (n === i ? { ...x, alt: e.target.value } : x)))} />
            <div className="actions left">
              <button type="button" className="ghost" aria-label={`Move ${what(i)} earlier`} disabled={i === 0} onClick={() => move(i, i - 1)}>Earlier</button>
              <button type="button" className="ghost" aria-label={`Move ${what(i)} later`} disabled={i === list.length - 1} onClick={() => move(i, i + 1)}>Later</button>
              <button type="button" className="ghost" aria-label={`Remove ${what(i)}`} disabled={i === 0 && !!d.video && list.length === 1} onClick={() => put(list.filter((_, n) => n !== i))}>Remove</button>
            </div></div>
        </li>
      ))}
    </ol>
  );
}
