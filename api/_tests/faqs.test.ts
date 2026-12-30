import { describe, expect, it, vi } from "vitest";
import { borrowerApp, makeHandler, type Reader } from "../_lib/faqs.js";
import { sign } from "../_lib/portal-api.js";
import { fakeAdmin, res, staffOk } from "./admin-harness.js";

const ID = "0193f7a0-0000-7000-8000-000000000001", TWO = "0193f7a0-0000-7000-8000-000000000002";
const VIEW = { v: { actor: "kj@ficium.net", can: { change: true, approve: true }, faqs: [], history: [] } };
const setup = (use: Reader | null = null, fail?: { match: string; err: unknown }) => {
  const db = fakeAdmin({ "api.faq_view": VIEW }, fail), kick = vi.fn(async () => undefined);
  const handler = makeHandler({ requireStaff: staffOk(), withAdmin: db.withAdmin, kick, use });
  const send = async (method: string, body?: unknown, query = {}) => { const r = res(); await handler({ method, headers: {}, body, query } as never, r); return r; };
  return { db, kick, send };
};
const TEXT = { country: "MU", topic: "Borrowing", question: "Can I repay early?", answer: "Your contract decides." };

describe("common questions API", () => {
  it("tells the borrower app at once when what clients see changes, and only then", async () => {
    const { db, kick, send } = setup();
    for (const b of [{ op: "save", ...TEXT }, { op: "save", id: ID, version: 2, ...TEXT }, { op: "ask", ids: [ID, TWO] },
      { op: "reject", id: ID, version: 3, note: "too vague for clients" }, { op: "withdraw", id: ID, version: 3 }, { op: "delete", id: ID, version: 3 }]) {
      expect((await send("POST", b)).code, b.op).toBe(200);
    }
    expect(kick).not.toHaveBeenCalled();
    expect(db.calls.filter((c) => !c.sql.includes("faq_view")).map((c) => c.params)).toEqual([
      [null, null, "MU", "Borrowing", "Can I repay early?", "Your contract decides."], [ID, 2, "MU", "Borrowing", "Can I repay early?", "Your contract decides."],
      [[ID, TWO]], [ID, 3, "reject", "too vague for clients"], [ID, 3, "withdraw", null], [ID, 3]]);

    for (const b of [{ op: "approve", id: ID, version: 3 }, { op: "hide", id: ID, version: 4, reason: "no longer true" }, { op: "order", country: "MU", ids: [TWO, ID] }]) {
      expect((await send("POST", b)).code, b.op).toBe(200);
    }
    expect(kick).toHaveBeenCalledTimes(3);
  });

  it("refuses what is incomplete before touching the database", async () => {
    const { db, send } = setup();
    for (const b of [{}, { op: "drop" }, { op: "save", ...TEXT, answer: "x" }, { op: "save", ...TEXT, answer: "x".repeat(1501) }, { op: "save", ...TEXT, country: "mu" }, { op: "save", ...TEXT, id: "x" },
      { op: "ask", ids: [] }, { op: "approve", id: ID }, { op: "reject", id: ID, version: 1, note: "no" }, { op: "hide", id: ID, version: 1 }, { op: "order", country: "MU", ids: ["x"] }, "{"]) {
      expect((await send("POST", b)).code, JSON.stringify(b)).toBe(400);
    }
    expect((await send("PUT")).code).toBe(405);
    expect(db.calls).toEqual([]);
  });

  it("asks the borrower app for the counts only after the permission check", async () => {
    const use = vi.fn(async () => ({ [ID]: { opened: 9, asked: 2 } }));
    expect((await setup(use).send("GET", undefined, { use: "1" })).body).toEqual({ use: { [ID]: { opened: 9, asked: 2 } } });
    const refused = await setup(use, { match: "faq_view", err: Object.assign(new Error("permission denied: faq.read"), { code: "42501" }) }).send("GET", undefined, { use: "1" });
    expect(refused.code).toBe(403);
    expect(use).toHaveBeenCalledTimes(1);
    expect((await setup().send("GET", undefined, { use: "1" })).code).toBe(503);
    expect((await setup(async () => { throw new Error("down"); }).send("GET", undefined, { use: "1" })).code).toBe(502);
  });

  it("signs the read, and keeps only counts from the answer", async () => {
    const env = { APP_ADMIN_SYNC_URL: "https://app.example/api/internal?op=admin-sync", APP_ADMIN_SYNC_SIGNING_KEY: "k" };
    const f = vi.fn(async (_url: unknown, _init?: RequestInit) => new Response(JSON.stringify({ faqs: { [ID]: { opened: 9, asked: "<b>" }, evil: { opened: 1 } } })));
    expect(await borrowerApp(env, f as never)!()).toEqual({ [ID]: { opened: 9, asked: 0 } });
    const [url, init] = f.mock.calls[0]!;
    expect(String(url)).toContain("op=admin-app");
    expect(init!.body).toBe('{"action":"faqs"}');
    expect((init!.headers as Record<string, string>)["Ficium-Signature"]?.split(",")[0]).toBe(sign('{"action":"faqs"}', "k").split(",")[0]);
    expect(borrowerApp({})).toBeNull();
  });
});
