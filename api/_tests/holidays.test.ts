/** Public holidays per country (portal-api db/145), four-eyes in the admin DB. */
import { describe, it, expect, vi } from "vitest";
import { makeHandler, buildRequest } from "../institutions.js";
import { describeChange } from "../_lib/change.js";
import { res, fakeAdmin, staffOk } from "./admin-harness.js";

const H = { authorization: "Bearer staff-token" };
const days = { "2027-01-01": "New Year", "2027-03-10": "Eid-Ul-Fitr", "2027-03-12": "National Day" };
const mu = { id: "MU:2027", country: "MU", name: "Mauritius", year: 2027, days, source: "Online", checked: false, online: null, banks: 1 };
const moved = { "2027-01-01": "New Year", "2027-03-11": "Eid-Ul-Fitr", "2027-03-12": "National Day" };
const ask = { op: "holidays.set", country: "MU", year: 2027, days: moved, reason: "Moon seen on 10 March" };
const portal = (row: any = mu) => vi.fn(async (_p: string, body: any) => { if (body.op === "holidays.list") return row ? [row] : []; if (body.op === "markets.list") return []; throw new Error(`unexpected ${body.op}`); });

describe("public holidays (portal admin site)", () => {
  it("builds one request per country and year, in date order", () => {
    const r = buildRequest({ ...ask, days: { "2027-03-12": " National Day ", "2027-03-11": "Eid-Ul-Fitr", "2027-01-01": "New Year" } });
    expect([r.key, r.label]).toEqual(["holidays:MU:2027", "MU 2027"]);
    expect(JSON.stringify(r.args)).toBe(JSON.stringify({ country: "MU", year: 2027, days: moved, reason: ask.reason }));
  });
  it.each([{ country: "MUS" }, { year: "x" }, { days: [] }, { days: { "2027-01-01": "x" } }, { days: { ...days, "2027-02-30": "x" } }, { days: { ...days, "2026-02-01": "x" } }, { days: { ...days, "2027-02-01": " " } }, { reason: "short" }])("refuses %j", (over) => {
    expect(() => buildRequest({ ...ask, ...over })).toThrow();
  });
  it("shows what is added and removed; an unchecked list can be confirmed as it is, a checked one can't", async () => {
    const { before, change } = await describeChange("holidays.set", buildRequest(ask).args, portal() as any, "tok");
    expect(before).toEqual({ exists: true, name: "Mauritius", days, checked: false });
    expect(change.rows).toContainEqual({ field: "Added or renamed", before: null, after: "2027-03-11 Eid-Ul-Fitr" });
    expect(change.rows).toContainEqual({ field: "Removed or renamed", before: "2027-03-10 Eid-Ul-Fitr", after: null });
    const same = buildRequest({ ...ask, days }).args;
    expect((await describeChange("holidays.set", same, portal() as any, "tok")).change.rows.some((r) => r.field.includes("renamed"))).toBe(false);
    await expect(describeChange("holidays.set", same, portal({ ...mu, checked: true }) as any, "tok")).rejects.toThrow("Nothing would change");
    expect((await describeChange("holidays.set", same, portal(null) as any, "tok")).before).toEqual({ exists: false });
  });
  it("the Countries page still works with a bank API that has no holidays yet", async () => {
    const db = fakeAdmin({ "api.change_request_list": { v: [] } }); const r = res();
    const old = vi.fn(async (_p: string, body: any) => { if (body.op === "markets.list") return []; throw new Error("unknown_op"); });
    await makeHandler({ requireStaff: staffOk(), withAdmin: db.withAdmin, portal: old as any })({ method: "GET", headers: H, query: { view: "countries" } } as any, r);
    expect(r.code).toBe(200); expect(r.body.holidays).toBeNull();
  });
});
