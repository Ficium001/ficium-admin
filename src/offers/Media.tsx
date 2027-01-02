import type { Draft } from "./api";

/** An offer's video and photos in the order clients swipe through them, cut as the app cuts them. */
export default function Media({ of: d }: { of: Pick<Draft, "image" | "video" | "alt" | "more"> }) {
  if (!d.image) return null;
  const all = 1 + (d.more?.length ?? 0), cut = d.video ? "preview square" : "preview";
  return (
    <div className={all > 1 ? "slides" : undefined} role={all > 1 ? "group" : undefined} aria-label={all > 1 ? `${all} to swipe through` : undefined} tabIndex={all > 1 ? 0 : undefined}>
      {/* oxlint-disable-next-line jsx-a11y/media-has-caption -- the words are in the video itself: the editor asks for it, as it starts without sound */}
      {d.video ? <video className={cut} src={d.video} poster={d.image} aria-label={d.alt ?? "Video"} controls playsInline preload="metadata" /> : <img className={cut} src={d.image} alt={d.alt ?? ""} />}
      {d.more?.map((m, i) => <img key={m.image} className={cut} src={m.image} alt={m.alt ?? `Photo ${i + 2}`} loading="lazy" />)}
    </div>
  );
}
