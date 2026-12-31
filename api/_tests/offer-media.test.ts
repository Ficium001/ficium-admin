import { describe, it, expect, vi } from "vitest";
import { isH264, makeHandler, type Deps } from "../offer-media.js";
import { MEDIA_LIMITS } from "../_lib/offers.js";
import { AuthError } from "../_lib/access.js";

function res() {
  const r: any = { code: 0, body: null, headers: {} as Record<string, string> };
  r.status = (c: number) => { r.code = c; return r; };
  r.json = (b: unknown) => { r.body = b; };
  r.setHeader = (k: string, v: string) => { r.headers[k] = v; };
  return r;
}
const staff = vi.fn(async () => "kj@ficium.net") as unknown as Deps["requireStaff"];
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32)]);
function req(body: Buffer, type: string, method = "POST") {
  return Object.assign((async function* () { yield body; })(), { method, headers: { "content-type": type } });
}

describe("POST /api/offer-media", () => {
  it("stores a real PNG under offers/ and returns its URL", async () => {
    const put = vi.fn(async () => ({ url: "https://media-uat.ficium.net/offers/123e4567-e89b-12d3-a456-426614174000.png" }));
    const r = res();
    await makeHandler({ requireStaff: staff, put })(req(PNG, "image/png"), r);
    expect(r.code).toBe(200);
    expect(put).toHaveBeenCalledWith(expect.stringMatching(/^offers\/[0-9a-f-]{36}\.png$/), PNG, "image/png");
  });
  it("rejects types it doesn't allow", async () => {
    const put = vi.fn(); const r = res();
    await makeHandler({ requireStaff: staff, put })(req(Buffer.from("<svg/>"), "image/svg+xml"), r);
    expect(r.code).toBe(415); expect(put).not.toHaveBeenCalled();
  });
  it("rejects a file whose bytes don't match its declared type", async () => {
    const put = vi.fn(); const r = res();
    await makeHandler({ requireStaff: staff, put })(req(Buffer.from("<html>not a png</html>"), "image/png"), r);
    expect(r.code).toBe(415); expect(put).not.toHaveBeenCalled();
  });
  it("rejects files over the size limit", async () => {
    const put = vi.fn(); const r = res();
    await makeHandler({ requireStaff: staff, put })(req(Buffer.concat([PNG, Buffer.alloc(MEDIA_LIMITS.imageBytes)]), "image/png"), r);
    expect(r.code).toBe(413); expect(put).not.toHaveBeenCalled();
  });
  it("stores an MP4 with H.264, larger than a picture may be, and refuses one that doesn't play everywhere", async () => {
    const box = (name: string, body: Buffer) => { const h = Buffer.alloc(8); h.writeUInt32BE(body.length + 8); h.write(name, 4); return Buffer.concat([h, body]); };
    // The brands of the file (ftyp) may say avc1 whatever is inside: only the index counts. Here it comes last, as cameras write it.
    const mp4 = (codec: string, size = 100) => Buffer.concat([box("ftyp", Buffer.from("isomavc1mp41")), box("mdat", Buffer.alloc(size)), box("moov", Buffer.from(`..stsd..${codec}..`))]);
    expect([isH264(mp4("avc1")), isH264(mp4("hvc1")), isH264(Buffer.from("not a video at all")), isH264(mp4("avc1").subarray(0, 60))]).toEqual([true, false, false, false]);
    const put = vi.fn(async () => ({ url: "x" })), send = async (b: Buffer) => { const r = res(); await makeHandler({ requireStaff: staff, put })(req(b, "video/mp4"), r); return r; };
    expect((await send(mp4("avc1", MEDIA_LIMITS.imageBytes + 1))).code).toBe(200);
    expect(put).toHaveBeenCalledWith(expect.stringMatching(/^offers\/[0-9a-f-]{36}\.mp4$/), expect.any(Buffer), "video/mp4");
    expect(await send(mp4("hvc1"))).toMatchObject({ code: 415, body: { error: expect.stringContaining("H.264") } });
    expect(await send(mp4("avc1", MEDIA_LIMITS.videoBytes))).toMatchObject({ code: 413, body: { error: "The video must be 20 MB or smaller" } });
    expect(put).toHaveBeenCalledTimes(1);
  });
  it("stores nothing for an unsigned-in caller", async () => {
    const put = vi.fn(); const r = res();
    const deny = vi.fn(async () => { throw new AuthError(401, "no"); }) as unknown as Deps["requireStaff"];
    await makeHandler({ requireStaff: deny, put })(req(PNG, "image/png"), r);
    expect(r.code).toBe(401); expect(put).not.toHaveBeenCalled();
  });
});
