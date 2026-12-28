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

  it("sends only the rules that change, and shows them in words", async () => {
    const r = buildRequest({ op: "market.set", country: "MU", acceptance_days: 10, late_charges_required: true, reason: "Set by our lawyer" });
    expect(r.args).toEqual({ country: "MU", acceptance_days: 10, late_charges_required: true, reason: "Set by our lawyer" });
    const p = vi.fn(async () => [{ ...mu, acceptance_days: 7, late_charges_required: false }]);
    const { change } = await describeChange("market.set", r.args, p as any, "tok");
    expect(change.rows).toContainEqual({ field: "Days to accept after bidding closes", before: "7 days", after: "10 days" });
    expect(change.rows).toContainEqual({ field: "Offers must state late charges", before: "No", after: "Yes" });
    expect(change.rows.some((x) => x.field === "Name clients see")).toBe(false);
  });

  it("opening a country needs who reviewed it", () => {
    const open = { op: "market.set", country: "KE", status: "live", reason: "Kenya is ready to open" };
    expect(() => buildRequest(open)).toThrow("who reviewed");
    expect(buildRequest({ ...open, reviewed_by: "A lawyer in Nairobi" }).args).toMatchObject({ status: "live", reviewed_by: "A lawyer in Nairobi" });
  });

  it.each([{ acceptance_days: 61 }, { acceptance_days: 1.5 }, { status: "open" }, { locale: "English" }, { late_charges_required: "yes" }, { disclosure: "toString" }])("refuses the rule %j", (over) => {
    expect(() => buildRequest({ op: "market.set", country: "KE", reason: "Kenya is ready to open", ...over })).toThrow();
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
