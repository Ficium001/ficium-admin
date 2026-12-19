import { describe, expect, it, vi } from "vitest";
import { makeHandler } from "../_lib/catalog.js";
import { route } from "../kyc.js";
import { res, fakeAdmin as harness, staffOk } from "./admin-harness.js";

const VIEW = { v: { actor: "kj@ficium.net", can: { change: true, approve: true }, published_version: 3, products: [], quiz: null, requests: [], history: [] } };
const ID = "0193f7a0-0000-7000-8000-000000000001";
const fakeAdmin = () => harness({ "api.catalog_view": VIEW });
const post = (body: unknown) => ({ method: "POST", headers: {}, body, query: {} }) as never;
const doc = { code: "leasing", label: "Vehicle Loan" };

describe("product catalogue API", () => {
  it("a save is applied and pushed to the app at once", async () => {
    const db = fakeAdmin(); const kick = vi.fn(async () => undefined); const r = res();
    await makeHandler({ requireStaff: staffOk(), withAdmin: db.withAdmin, kick })(
      post({ op: "save", code: "leasing", doc, version: 2, reason: "clearer question wording" }), r);
    expect(r.code).toBe(200);
    expect(db.calls[0]).toEqual({ sql: expect.stringContaining("api.catalog_save_product"), params: ["leasing", JSON.stringify(doc), 2, "clearer question wording"] });
    expect(kick).toHaveBeenCalledOnce();
  });

  it("switching on or wider limits is a request: nothing pushed until approved", async () => {
    const db = fakeAdmin(); const kick = vi.fn(async () => undefined); const r = res();
    await makeHandler({ requireStaff: staffOk(), withAdmin: db.withAdmin, kick })(
      post({ op: "request", code: "green-car", doc: { ...doc, code: "green-car" }, version: 0, reason: "ready to offer it" }), r);
    expect(db.calls[0]!.sql).toContain("api.catalog_change_request");
    expect(kick).not.toHaveBeenCalled();
  });

  it("delete, reorder and the quiz go to their own functions", async () => {
    const db = fakeAdmin(); const kick = vi.fn(async () => undefined); const h = makeHandler({ requireStaff: staffOk(), withAdmin: db.withAdmin, kick });
    await h(post({ op: "delete", code: "overdraft", version: 1, reason: "not offered any more" }), res());
    await h(post({ op: "reorder", codes: ["leasing", "mortgage"], reason: "vehicle loans first" }), res());
    await h(post({ op: "quiz", doc: { enabled: true }, version: 1, reason: "new wording for the quiz" }), res());
    expect(db.calls.map((c) => c.sql).filter((s) => !s.includes("catalog_view"))).toEqual([
      expect.stringContaining("api.catalog_delete_product"),
      expect.stringContaining("api.catalog_reorder"),
      expect.stringContaining("api.catalog_save_quiz"),
    ]);
    expect(kick).toHaveBeenCalledTimes(3);
  });

  it("approval pushes the change; reject needs a reason", async () => {
    const db = fakeAdmin(); const kick = vi.fn(async () => undefined); const h = makeHandler({ requireStaff: staffOk(), withAdmin: db.withAdmin, kick });
    const r1 = res(); await h(post({ op: "approve", id: ID, version: 1 }), r1);
    expect(db.calls[0]!.sql).toContain("api.catalog_change_approve"); expect(kick).toHaveBeenCalledOnce();
    const r2 = res(); await h(post({ op: "reject", id: ID, version: 1, note: "no" }), r2);
    expect(r2.code).toBe(400);
  });

  it("refuses bad input before touching the database", async () => {
    const db = fakeAdmin(); const h = makeHandler({ requireStaff: staffOk(), withAdmin: db.withAdmin, kick: async () => undefined });
    for (const body of [
      { op: "save", code: "DROP TABLE", doc, version: 1, reason: "a long enough reason" },
      { op: "save", code: "leasing", doc: [1, 2], version: 1, reason: "a long enough reason" },
      { op: "save", code: "leasing", doc: { big: "x".repeat(70_000) }, version: 1, reason: "a long enough reason" },
      { op: "save", code: "leasing", doc, version: 1, reason: "short" },
      { op: "save", code: "leasing", doc, reason: "a long enough reason" },
      { op: "nuke", code: "leasing", doc, version: 1, reason: "a long enough reason" },
      { op: "reorder", codes: ["ok", "Bad Code"], reason: "a long enough reason" },
      { op: "approve", id: "not-a-uuid", version: 1 },
    ]) {
      const r = res(); await h(post(body), r);
      expect(r.code, JSON.stringify(body).slice(0, 60)).toBe(400);
    }
    expect(db.calls).toEqual([]);
  });

  it("is served from the shared /api/kyc file as ?module=products", async () => {
    const kyc = vi.fn(), releases = vi.fn(), marketplace = vi.fn(), settings = vi.fn(), products = vi.fn();
    const h = route(kyc, releases, marketplace, settings, products);
    h({ query: { module: "products" } } as never, {} as never);
    expect(products).toHaveBeenCalledOnce(); expect(kyc).not.toHaveBeenCalled();
  });
});
