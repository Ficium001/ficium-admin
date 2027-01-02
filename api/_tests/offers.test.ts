import { describe, expect, it, vi } from "vitest";
import { AuthError } from "../_lib/access.js";
import { parseOffer } from "../_lib/offers.js";
import { sign } from "../_lib/portal-api.js";
import { borrowerApp, makeHandler, type Reader, type Use } from "../offers.js";
import { fakeAdmin, res, staffOk } from "./admin-harness.js";

const ID = "0193f7a0-0000-7000-8000-000000000001";
const IMAGE = "https://media-uat.ficium.net/offers/123e4567-e89b-12d3-a456-426614174000.webp";
const VIDEO = IMAGE.replace(".webp", ".mp4");
const OFFER = { category: "vehicle", product: "leasing", title: "A car, new or used", text: "Say which car and what you can put down.", image: null, video: null, alt: null, more: null, amount: 800_000, term: 60, days: 14, starts_at: null };
const VIEW = { v: { actor: "kj@ficium.net", posts: [] } };
const setup = (counts: Reader | null = null, fail?: { match: string; err: unknown }) => {
  const db = fakeAdmin({ "api.offer_posts_view": VIEW }, fail), kick = vi.fn(async () => undefined);
  const handler = makeHandler({ requireStaff: staffOk(), withAdmin: db.withAdmin, kick, counts: () => counts });
  const send = async (method: string, body?: unknown, query = {}) => { const r = res(); await handler({ method, headers: {}, body, query } as never, r); return r; };
  return { db, kick, send };
};

describe("an offer", () => {
  it("is trimmed, and keeps only what we know", () => {
    expect(parseOffer({ ...OFFER, title: "  A car, new or used ", bank: "A bank", alt: "left over from a picture" })).toEqual(OFFER);
    expect(parseOffer({ ...OFFER, image: IMAGE, video: VIDEO, alt: "A red car", starts_at: "2027-01-05T00:00:00+04:00" })).toMatchObject({ image: IMAGE, video: VIDEO, alt: "A red car", starts_at: "2027-01-04T20:00:00.000Z" });
  });
  it.each([
    [{ category: "" }, "Choose a category"], [{ product: "Leasing!" }, "Choose a product"], [{ title: "x" }, "title"], [{ text: "short" }, "text"],
    [{ title: "From 6.25% a year" }, "Leave out rates"], [{ text: "Only 7 % until Friday comes." }, "Leave out rates"],
    [{ image: "https://evil.example.com/offers/x.png", alt: "A red car" }, "other sites"], [{ image: "https://media.ficium.net.evil.com/offers/x.png", alt: "A red car" }, "other sites"],
    [{ image: IMAGE }, "Describe the picture"],
    [{ more: [{ image: IMAGE }] }, "Upload the first photo"], [{ image: IMAGE, alt: "A red car", more: [{ image: "https://evil.example.com/offers/1.webp" }] }, "other sites"],
    [{ image: IMAGE, alt: "A red car", more: [{ image: IMAGE, alt: "x".repeat(201) }] }, "up to 200"], [{ video: VIDEO }, "A video needs a picture"], [{ image: IMAGE, alt: "A red car", video: IMAGE }, "Upload the video here"], [{ image: IMAGE, alt: "A red car", video: "https://evil.example.com/offers/1.mp4" }, "other sites"], [{ term: null }, "an amount and a number of months"], [{ amount: "800000" }, "an amount and a number of months"],
    [{ days: 0 }, "1 to 90"], [{ days: 91 }, "1 to 90"], [{ days: 1.5 }, "1 to 90"], [{ starts_at: "soon" }, "start date"],
  ])("refuses %j", (patch, why) => { expect(parseOffer({ ...OFFER, ...patch })).toContain(why); });
});

describe("offers API", () => {
  it("takes any number of photos, in order, with or without words", () => {
    const more = Array.from({ length: 40 }, (_, i) => ({ image: IMAGE.replace(".webp", "").concat(`-${i}.webp`), ...(i % 2 && { alt: ` Seat ${i} ` }) }));
    const got = parseOffer({ ...OFFER, image: IMAGE, alt: "A red car", more }) as { more: { image: string; alt?: string }[] };
    expect([got.more.length, got.more[0], got.more[1]!.alt]).toEqual([40, { image: more[0]!.image }, "Seat 1"]);
  });
  it("tells the borrower app at once when what clients see changes, and only then", async () => {
    const { db, kick, send } = setup();
    for (const b of [{ op: "save", country: "MU", offer: OFFER }, { op: "save", id: ID, version: 2, country: "MU", offer: OFFER, ask: true, actor: "attacker@x.com" },
      { op: "reject", id: ID, version: 3, note: "too vague for clients" }, { op: "withdraw", id: ID, version: 3 }, { op: "delete", id: ID, version: 3 }]) {
      expect((await send("POST", b)).code, b.op).toBe(200);
    }
    expect(kick).not.toHaveBeenCalled();
    const doc = JSON.stringify({ ...OFFER, country: "MU" });
    expect(db.calls.filter((c) => !c.sql.includes("posts_view")).map((c) => c.params)).toEqual([
      [null, null, doc, false], [ID, 2, doc, true], [ID, 3, "reject", "too vague for clients"], [ID, 3, "withdraw", null], [ID, 3]]);

    const now = [{ op: "approve", id: ID, version: 3 }, { op: "stop", id: ID, version: 4, reason: "the picture shows a brand" },
      { op: "category-save", label: " Boats " }, { op: "category-save", code: "home", label: "Your home" }, { op: "category-order", codes: ["home", "savings"] }, { op: "category-delete", code: "home" }];
    for (const b of now) expect((await send("POST", b)).code, b.op).toBe(200);
    expect(kick).toHaveBeenCalledTimes(now.length);
    expect(db.calls.filter((c) => c.sql.includes("category")).map((c) => c.params)).toEqual([[null, "Boats"], ["home", "Your home"], [["home", "savings"]], ["home"]]);
  });

  it("refuses what is incomplete before touching the database", async () => {
    const { db, send } = setup();
    for (const b of [{}, { op: "publish", id: ID, version: 1 }, { op: "save", offer: OFFER }, { op: "save", country: "MU", offer: { ...OFFER, title: "" } }, { op: "save", country: "MU", offer: OFFER, id: "x" },
      { op: "approve", id: ID }, { op: "reject", id: ID, version: 1, note: "no" }, { op: "stop", id: ID, version: 1 }, { op: "category-save", label: "x" }, { op: "category-save", label: "Home", code: "x;y" },
      { op: "category-order", codes: [] }, { op: "category-delete" }, "{"]) {
      expect((await send("POST", b)).code, JSON.stringify(b)).toBe(400);
    }
    expect((await send("PUT")).code).toBe(405);
    expect(db.calls).toEqual([]);
  });

  it("touches nothing when the caller isn't signed in, and passes on the database's reason", async () => {
    const db = fakeAdmin(), r = res();
    await makeHandler({ requireStaff: async () => { throw new AuthError(401, "no"); }, withAdmin: db.withAdmin, kick: vi.fn(), counts: () => null })({ method: "POST", headers: {}, body: { op: "delete", id: ID, version: 1 } } as never, r);
    expect(r.code).toBe(401);
    expect(db.withAdmin).not.toHaveBeenCalled();

    const refused = async (err: unknown) => { const t = setup(null, { match: "offer_post_decide", err }); const x = await t.send("POST", { op: "approve", id: ID, version: 2 }); expect(t.kick).not.toHaveBeenCalled(); return x; };
    expect(await refused(Object.assign(new Error("four-eyes: you wrote it"), { code: "42501" }))).toMatchObject({ code: 403, body: { error: "four-eyes: you wrote it" } });
    expect((await refused(Object.assign(new Error("changed"), { code: "40001" }))).code).toBe(409);
    const hidden = await refused(new Error("password=hunter2"));
    expect(hidden.code).toBe(500);
    expect(JSON.stringify(hidden.body)).not.toContain("hunter2");
  });

  it("asks the borrower app for the counts only after the permission check", async () => {
    const all: Use = { posts: {}, days: [] }, counts = vi.fn(async (_days: number, _post?: string) => all);
    expect((await setup(counts).send("GET", undefined, { use: "1" })).body).toEqual({ use: all });
    await setup(counts).send("GET", undefined, { use: "1", days: "30", post: ID });
    expect(counts.mock.calls).toEqual([[0, undefined], [30, ID]]);
    expect((await setup(counts).send("GET", undefined, { use: "1", post: "x" })).code).toBe(400);
    expect((await setup(counts).send("GET", undefined, { use: "1", days: "31" })).code).toBe(400);
    const refused = await setup(counts, { match: "posts_view", err: Object.assign(new Error("permission denied: offer.read"), { code: "42501" }) }).send("GET", undefined, { use: "1" });
    expect(refused.code).toBe(403);
    expect(counts).toHaveBeenCalledTimes(2);
    expect((await setup().send("GET", undefined, { use: "1" })).code).toBe(503);
    expect((await setup(async () => { throw new Error("down"); }).send("GET", undefined, { use: "1" })).code).toBe(502);
  });

  it("signs the read, and keeps only counts from the answer", async () => {
    const env = { APP_ADMIN_SYNC_URL: "https://app.example/api/internal?op=admin-sync", APP_ADMIN_SYNC_SIGNING_KEY: "k" };
    const f = vi.fn(async (_url: unknown, _init?: RequestInit) => new Response(JSON.stringify({ offers: { posts: { [ID]: { viewed: 80, opened: 9, asked: "<b>", done: 1, bank: "A bank" }, evil: { opened: 1 } }, days: [{ day: "2027-01-05", viewed: 80, x: 1 }, { day: "<b>" }] } })));
    expect(await borrowerApp(env, f as never)!(7)).toEqual({
      posts: { [ID]: { viewed: 80, people: 0, opened: 9, saved: 0, shared: 0, played: 0, finished: 0, asked: 0, answered: 0, accepted: 0, done: 1 } },
      days: [{ day: "2027-01-05", viewed: 80, opened: 0, saved: 0, shared: 0, asked: 0 }] });
    const [url, init] = f.mock.calls[0]!;
    expect(String(url)).toContain("op=admin-app");
    expect((init!.headers as Record<string, string>)["Ficium-Signature"]?.split(",")[0]).toBe(sign('{"action":"offers","days":7}', "k").split(",")[0]);
    expect(borrowerApp({})).toBeNull();
  });
});
