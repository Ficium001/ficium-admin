import { describe, it, expect, vi } from "vitest";
import { r2Put, mediaPut, MediaNotConfigured } from "../_lib/media.js";

const ENV = {
  R2_ACCOUNT_ID: "0123456789abcdef0123456789abcdef", R2_BUCKET: "ficium-media-uat",
  R2_ACCESS_KEY_ID: "id", R2_SECRET_ACCESS_KEY: "secret", MEDIA_PUBLIC_URL: "https://media-uat.ficium.net/",
};
const KEY = "offers/123e4567-e89b-12d3-a456-426614174000.png";

describe("R2 media storage", () => {
  it("is off when nothing is configured", () => { expect(r2Put({})).toBeNull(); });

  it("fails closed when only partly configured", () => {
    expect(() => r2Put({ ...ENV, R2_SECRET_ACCESS_KEY: undefined })).toThrow(MediaNotConfigured);
    expect(() => r2Put({ ...ENV, MEDIA_PUBLIC_URL: "https://evil.example.com" })).toThrow(MediaNotConfigured);
    expect(() => r2Put({ ...ENV, R2_BUCKET: "Bad_Bucket" })).toThrow(MediaNotConfigured);
  });

  it("signs a create-only PUT to the bucket and returns the public URL", async () => {
    const f = vi.fn(async (_r: Request) => new Response(null, { status: 200 }));
    const out = await r2Put(ENV, f as unknown as typeof fetch)!(KEY, Buffer.from("img"), "image/png");
    expect(out.url).toBe(`https://media-uat.ficium.net/${KEY}`);
    const r = f.mock.calls[0]![0];
    expect(r.method).toBe("PUT");
    expect(r.url).toBe(`https://${ENV.R2_ACCOUNT_ID}.r2.cloudflarestorage.com/ficium-media-uat/${KEY}`);
    expect(r.headers.get("if-none-match")).toBe("*");
    expect(r.headers.get("content-type")).toBe("image/png");
    expect(r.headers.get("authorization")).toMatch(/^AWS4-HMAC-SHA256 Credential=id\//);
  });

  it("refuses unexpected keys and surfaces R2 errors", async () => {
    const f = vi.fn(async () => new Response(null, { status: 412 }));
    const put = r2Put(ENV, f as unknown as typeof fetch)!;
    await expect(put("../x.png", Buffer.from("x"), "image/png")).rejects.toThrow(/unexpected object key/);
    await expect(put(KEY, Buffer.from("x"), "image/png")).rejects.toThrow(/412/);
  });

  it("fails closed when R2 is not configured", async () => {
    await expect(mediaPut({})(KEY, Buffer.from("x"), "image/png")).rejects.toThrow(MediaNotConfigured);
    await expect(mediaPut({ VERCEL: "1" })(KEY, Buffer.from("x"), "image/png")).rejects.toThrow(MediaNotConfigured);
  });
});
