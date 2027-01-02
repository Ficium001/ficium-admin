import { describe, expect, it, vi } from "vitest";
import { makeHandler } from "../_lib/markets.js";
import { makeHandler as makeCatalog } from "../_lib/catalog.js";
import { route } from "../kyc.js";
import { res, fakeAdmin as harness, staffOk } from "./admin-harness.js";

const ID = "0193f7a0-0000-7000-8000-000000000001";
const rules = { name: "Kenya", timezone: "Africa/Nairobi" };
const why = "opening in East Africa";
const post = (body: unknown) => ({ method: "POST", headers: {}, body, query: {} }) as never;
const setup = (make = makeHandler) => {
  const db = harness({ "api.market_view": { v: { countries: [] } }, "api.catalog_view": { v: { products: [] } } });
  const kick = vi.fn(async () => undefined);
  return { db, kick, h: make({ requireStaff: staffOk(), withAdmin: db.withAdmin, kick }) };
};

describe("countries API", () => {
  it("adding and saving are applied and sent; a request is not, until approved", async () => {
    const { db, kick, h } = setup();
    await h(post({ op: "add", country: "KE", currency: "KES", rules, like: "MU", reason: why }), res());
    await h(post({ op: "save", country: "KE", rules, version: 1, reason: why }), res());
    expect(kick).toHaveBeenCalledTimes(2);
    await h(post({ op: "request", country: "KE", rules, status: "live", version: 2, reason: why }), res());
    expect(kick).toHaveBeenCalledTimes(2);
    await h(post({ op: "approve", id: ID, version: 1 }), res());
    expect(kick).toHaveBeenCalledTimes(3);
    expect(db.calls.filter((c) => !c.sql.includes("market_view")).map((c) => c.params)).toEqual([
      ["KE", "KES", JSON.stringify(rules), "MU", why], ["KE", JSON.stringify(rules), 1, why], ["KE", JSON.stringify(rules), "live", 2, why], [ID, 1, "approve", null]]);
  });
  it("refuses bad input before touching the database", async () => {
    const { db, h } = setup();
    for (const body of [
      { op: "add", country: "Kenya", currency: "KES", rules, like: "MU", reason: why }, { op: "add", country: "KE", currency: "shs", rules, like: "MU", reason: why },
      { op: "add", country: "KE", currency: "KES", rules, reason: why }, { op: "save", country: "KE", rules, reason: why }, { op: "save", country: "KE", version: 1, reason: why },
      { op: "save", country: "KE", rules: [1], version: 1, reason: why }, { op: "save", country: "KE", rules, version: 1, reason: "short" },
      { op: "request", country: "KE", rules, status: "draft", version: 1, reason: why }, { op: "reject", id: ID, version: 1, note: "no" }, { op: "approve", id: "1", version: 1 }, { op: "nuke" }, undefined,
    ]) { const r = res(); await h(post(body), r); expect(r.code, JSON.stringify(body)).toBe(400); }
    expect(db.calls).toEqual([]);
  });
  it("is reached at module=markets", async () => {
    const other = vi.fn(), markets = vi.fn();
    await route(other, other, other, other, other, other, markets)({ query: { module: "markets" } } as never, res());
    expect(markets).toHaveBeenCalledOnce(); expect(other).not.toHaveBeenCalled();
  });
});

describe("a product catalogue per country", () => {
  it("chooses the country first, in the same transaction, for reads, changes and decisions", async () => {
    const { db, h } = setup(makeCatalog);
    await h({ method: "GET", headers: {}, query: { module: "products", country: "KE" } } as never, res());
    await h(post({ country: "KE", op: "delete", code: "leasing", version: 1, reason: why }), res());
    await h(post({ country: "KE", op: "approve", id: ID, version: 1 }), res());
    const first = db.calls.filter((_, i, all) => i === 0 || all[i - 1]!.sql.includes("catalog_view"));
    expect(first).toEqual(Array(3).fill({ sql: "select api.catalog_in($1)", params: ["KE"] }));
    expect(db.sessions).toHaveLength(3);
  });
  it("refuses what isn't a country, and leaves Mauritius as it was", async () => {
    const { db, h } = setup(makeCatalog); const r = res();
    await h({ method: "GET", headers: {}, query: { country: "ke'--" } } as never, r);
    expect(r.code).toBe(400); expect(db.calls).toEqual([]);
    await h({ method: "GET", headers: {}, query: {} } as never, res());
    expect(db.calls.map((c) => c.sql)).toEqual(["select api.catalog_view() as v"]);
  });
});
