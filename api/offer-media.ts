/**
 * POST /api/offer-media  (raw body: a JPEG, PNG or WebP up to 2 MB, or an MP4 with H.264 video up to 20 MB)
 *   -> { url }
 * Stores it in Cloudflare R2 under offers/ (_lib/media.ts), served at
 * MEDIA_PUBLIC_URL. The URL is unguessable but public; it only appears to
 * borrowers once an offer using it is approved and published. Objects are
 * create-only. This app holds no Supabase keys; its only DB logins are
 * single-purpose roles.
 */
import { randomUUID } from "node:crypto";
import { requireStaff, AuthError } from "./_lib/access.js";
import { MEDIA_LIMITS } from "./_lib/offers.js";
import { onlyOn } from "./_lib/site.js";
import { mediaPut, type Put } from "./_lib/media.js";
import type { Res } from "./_lib/http.js";

type Req = AsyncIterable<Buffer | string> & { method?: string; headers: Record<string, string | string[] | undefined> };

/** An MP4 every phone and browser plays: its index (moov) names H.264. An iPhone's own HEVC doesn't play everywhere. */
export function isH264(b: Buffer): boolean {
  if (b.length < 16 || b.toString("latin1", 4, 8) !== "ftyp") return false;
  for (let at = 0; at + 8 <= b.length;) {
    const small = b.readUInt32BE(at), size = small === 1 && at + 16 <= b.length ? Number(b.readBigUInt64BE(at + 8)) : small === 0 ? b.length - at : small;
    if (size < 8) return false;
    if (b.toString("latin1", at + 4, at + 8) === "moov") return b.subarray(at, at + size).includes("avc1");
    at += size;
  }
  return false;
}

const { imageBytes, videoBytes } = MEDIA_LIMITS;
const TYPES: Record<string, { ext: string; max: number; magic: (b: Buffer) => boolean }> = {
  "image/jpeg": { ext: "jpg", max: imageBytes, magic: (b) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  "image/png": { ext: "png", max: imageBytes, magic: (b) => b.length > 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
  "image/webp": { ext: "webp", max: imageBytes, magic: (b) => b.length > 12 && b.toString("ascii", 0, 4) === "RIFF" && b.toString("ascii", 8, 12) === "WEBP" },
  "video/mp4": { ext: "mp4", max: videoBytes, magic: isH264 },
};

export type Deps = {
  requireStaff: typeof requireStaff;
  put: Put;
};

const live: Deps = {
  requireStaff,
  // Resolved per call: a misconfiguration fails this upload, not the server.
  put: (path, body, contentType) => mediaPut()(path, body, contentType),
};

async function readBody(req: Req, limit: number): Promise<Buffer | null> {
  const chunks: Buffer[] = []; let size = 0;
  for await (const c of req) {
    const b = typeof c === "string" ? Buffer.from(c) : c;
    size += b.length;
    if (size > limit) return null;
    chunks.push(b);
  }
  return Buffer.concat(chunks);
}

export function makeHandler(deps: Deps) {
  return async function handler(req: Req, res: Res) {
    res.setHeader("Cache-Control", "no-store");
    let actor: string;
    try {
      actor = await deps.requireStaff(req.headers);
    } catch (e) {
      const status = e instanceof AuthError ? e.status : 401;
      return res.status(status).json({ error: e instanceof Error ? e.message : "Not signed in" });
    }
    if (req.method !== "POST") { res.setHeader("Allow", "POST"); return res.status(405).json({ error: "Method not allowed" }); }

    const ct = String(req.headers["content-type"] ?? "").split(";")[0]!.trim().toLowerCase();
    const type = TYPES[ct];
    if (!type) return res.status(415).json({ error: "Use a JPEG, PNG or WebP picture, or an MP4 video" });
    const video = ct === "video/mp4", tooBig = video ? "The video must be 20 MB or smaller" : "The picture must be 2 MB or smaller";
    const declared = Number(req.headers["content-length"] ?? 0);
    if (declared > type.max) return res.status(413).json({ error: tooBig });

    try {
      const body = await readBody(req, type.max);
      if (!body) return res.status(413).json({ error: tooBig });
      if (!type.magic(body)) return res.status(415).json({ error: video ? "This video can't play on every phone. Save it as MP4 with H.264, then try again" : "The file isn't a valid picture of that type" });
      const { url } = await deps.put(`offers/${randomUUID()}.${type.ext}`, body, ct);
      console.info("offer media uploaded", actor, url);
      return res.status(200).json({ url });
    } catch (e: any) {
      console.error("offer media error", e?.message);
      return res.status(500).json({ error: "Upload failed. Nothing was stored" });
    }
  };
}

export default onlyOn("app", makeHandler(live));
