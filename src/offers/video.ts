/** Before a video is uploaded: can it be played here, is it short enough, and a still of it for a picture. */
import { MEDIA_LIMITS } from "../../api/_lib/offers";

const once = (el: HTMLVideoElement, what: string) => new Promise<void>((ok, no) => {
  const t = setTimeout(() => no(new Error("This video can't be read. Save it as MP4 with H.264, then try again")), 15_000);
  el.addEventListener(what, () => { clearTimeout(t); ok(); }, { once: true });
  el.addEventListener("error", () => { clearTimeout(t); no(new Error("This video can't be played here. Save it as MP4 with H.264, then try again")); }, { once: true });
});

export async function stillOf(file: File): Promise<File> {
  if (file.type !== "video/mp4") throw new Error("Choose an MP4 video");
  if (file.size > MEDIA_LIMITS.videoBytes) throw new Error("The video must be 20 MB or smaller");
  const url = URL.createObjectURL(file), v = document.createElement("video");
  try {
    v.muted = true; v.playsInline = true; v.preload = "auto"; v.src = url;
    await once(v, "loadeddata");
    if (v.duration > MEDIA_LIMITS.videoSeconds + 0.5) throw new Error(`The video must be ${MEDIA_LIMITS.videoSeconds} seconds or shorter`);
    const there = once(v, "seeked");
    v.currentTime = Math.min(1, v.duration / 2);
    await there;
    const scale = Math.min(1, 1080 / Math.max(v.videoWidth, v.videoHeight)), c = document.createElement("canvas");
    c.width = Math.round(v.videoWidth * scale); c.height = Math.round(v.videoHeight * scale);
    c.getContext("2d")!.drawImage(v, 0, 0, c.width, c.height);
    const blob = await new Promise<Blob | null>((ok) => c.toBlob(ok, "image/jpeg", 0.85));
    if (!blob) throw new Error("A picture of this video couldn't be made: upload one yourself");
    return new File([blob], "still.jpg", { type: "image/jpeg" });
  } finally { URL.revokeObjectURL(url); }
}
