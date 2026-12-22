/** Countries: the yearly-cost wording per country (portal-api db/111), four-eyes in the admin DB. */
import { describe, it, expect, vi } from "vitest";
import { makeHandler, buildRequest } from "../institutions.js";
import { describeChange } from "../_lib/change.js";
import { res, fakeAdmin, staffOk } from "./admin-harness.js";

const H = { authorization: "Bearer staff-token" };
const mu = { country: "MU", name: "Mauritius", currency: "MUR", status: "live", apr_label: "APR", apr_note: "Every fee counted.", apr_method: "nominal", live_offers: 0 };
const ask = { op: "market.set", country: "MU", apr_label: "Effective annual cost", apr_note: "", apr_method: "effective", reason: "Counsel's advice, January 2027" };
const portal = () => vi.fn(async (_p: string, body: any) => { if (body.op === "markets.list") return [mu]; throw new Error(`unexpected ${body.op}`); });

describe("countries (portal admin site)", () => {
  it("builds one request per country, with no bank in it", () => {
    const r = buildRequest(ask);
    expect(r.key).toBe("market:MU");
    expect(r.args).toEqual({ country: "MU", apr_label: "Effective annual cost", apr_note: "", apr_method: "effective", reason: ask.reason });
  });

  it.each([{ country: "mu" }, { apr_label: "A" }, { apr_label: "x".repeat(31) }, { apr_label: "two\nlines" },
    { apr_note: "x".repeat(301) }, { apr_method: "flat" }, { reason: "short" }])("refuses %j", (over) => {
    expect(() => buildRequest({ ...ask, ...over })).toThrow();
  });

  it("shows the wording now and after, and refuses a change that changes nothing", async () => {
    const { before, change } = await describeChange("market.set", buildRequest(ask).args, portal() as any, "tok");
    expect(before).toEqual({ name: "Mauritius", apr_label: "APR", apr_note: "Every fee counted.", apr_method: "nominal" });
    expect(change.rows).toContainEqual({ field: "Name clients see", before: "APR", after: "Effective annual cost" });
    expect(change.rows).toContainEqual({ field: "Explanation", before: "Every fee counted.", after: "None" });
    await expect(describeChange("market.set", { ...mu }, portal() as any, "tok")).rejects.toThrow("Nothing would change");
  });

  it("stores the request in the admin DB and only reads the portal", async () => {
    const db = fakeAdmin({ "api.change_request_create": { v: { id: "r1", status: "pending" } } }); const p = portal(); const r = res();
    await makeHandler({ requireStaff: staffOk(), withAdmin: db.withAdmin, portal: p as any })({ method: "POST", headers: H, body: { action: "request", ...ask } }, r);
    expect(r.code).toBe(200);
    expect(db.calls[0]!.params!.slice(0, 3)).toEqual(["market.set", "market:MU", "MU"]);
    expect(p.mock.calls.every((c) => c[0] === "query")).toBe(true);
  });

  it("view=countries needs the read permission first", async () => {
    const db = fakeAdmin({ "api.change_request_list": { v: [] } }); const r = res();
    await makeHandler({ requireStaff: staffOk(), withAdmin: db.withAdmin, portal: portal() as any })({ method: "GET", headers: H, query: { view: "countries" } } as any, r);
    expect(r.code).toBe(200); expect(r.body.countries[0].name).toBe("Mauritius");
    expect(db.calls[0]!.sql).toContain("api.require_permission('institutions.read')");
  });
});
