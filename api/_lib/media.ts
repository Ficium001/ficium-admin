/**
 * Public media storage for offer images: Cloudflare R2 (S3 API), served at
 * MEDIA_PUBLIC_URL (https://media<suffix>.ficium.net, ficium-infra Terraform).
 *
 * The R2 key is an API token scoped to the one bucket (Object Read & Write).
 * Writes are create-only (If-None-Match: *): an existing object can never be
 * overwritten, so a published image can't be swapped behind an approved offer.
 *
 * Vercel Blob stays as a fallback only while the Vercel deployment still runs
 * (no R2 config there); delete it with Vercel.
 */
import { AwsClient } from "aws4fetch";

export type Put = (path: string, body: Buffer, contentType: string) => Promise<{ url: string }>;
type Env = Record<string, string | undefined>;

export class MediaNotConfigured extends Error {}

const BUCKET = /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/;
const ACCOUNT = /^[0-9a-f]{32}$/;
const PUBLIC = /^https:\/\/media(-[a-z]+)?\.ficium\.net$/;

export function r2Put(env: Env, fetchImpl: typeof fetch = fetch): Put | null {
  const { R2_ACCOUNT_ID: account, R2_BUCKET: bucket, R2_ACCESS_KEY_ID: id, R2_SECRET_ACCESS_KEY: secret } = env;
  const base = env.MEDIA_PUBLIC_URL?.replace(/\/+$/, "");
  if (!account && !bucket && !id && !secret && !base) return null;
  // Partly configured is a mistake, not a fallback: fail closed and say what's wrong.
  if (!account || !ACCOUNT.test(account)) throw new MediaNotConfigured("R2_ACCOUNT_ID missing or malformed");
  if (!bucket || !BUCKET.test(bucket)) throw new MediaNotConfigured("R2_BUCKET missing or malformed");
  if (!id || !secret) throw new MediaNotConfigured("R2 access key missing");
  if (!base || !PUBLIC.test(base)) throw new MediaNotConfigured("MEDIA_PUBLIC_URL must be https://media[-env].ficium.net");

  const client = new AwsClient({ accessKeyId: id, secretAccessKey: secret, service: "s3", region: "auto" });
  const endpoint = `https://${account}.r2.cloudflarestorage.com/${bucket}`;
  return async (path, body, contentType) => {
    if (!/^offers\/[0-9a-f-]{36}\.(jpg|png|webp)$/.test(path)) throw new Error("Refusing an unexpected object key");
    const r = await client.sign(`${endpoint}/${path}`, {
      method: "PUT",
      body,
      headers: {
        "Content-Type": contentType,
        "Cache-Control": "public, max-age=31536000, immutable",
        "If-None-Match": "*",
      },
    });
    const res = await fetchImpl(r, { signal: AbortSignal.timeout(15_000) });
    if (!res.ok) throw new Error(`R2 put failed: ${res.status}`);
    return { url: `${base}/${path}` };
  };
}

/** Legacy: Vercel Blob, only on the Vercel deployment until it is retired. */
const vercelPut: Put = async (path, body, contentType) => {
  const { put } = await import("@vercel/blob");
  return put(path, body, { access: "public", contentType, addRandomSuffix: true, cacheControlMaxAge: 31_536_000 });
};

export function mediaPut(env: Env = process.env): Put {
  const r2 = r2Put(env);
  if (r2) return r2;
  if (env.VERCEL) return vercelPut;
  return async () => { throw new MediaNotConfigured("Media storage is not configured (R2_* / MEDIA_PUBLIC_URL)"); };
}
