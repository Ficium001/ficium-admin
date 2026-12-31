import type { Draft } from "./api";

/** An offer's picture or video, cut as the app cuts it. */
export default function Media({ of: d }: { of: Pick<Draft, "image" | "video" | "alt"> }) {
  // oxlint-disable-next-line jsx-a11y/media-has-caption -- the words are in the video itself: the editor asks for it, as it starts without sound
  if (d.video) return <video className="preview square" src={d.video} poster={d.image ?? undefined} aria-label={d.alt ?? "Video"} controls playsInline preload="metadata" />;
  return d.image ? <img className="preview" src={d.image} alt={d.alt ?? ""} /> : null;
}
