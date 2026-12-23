/** Products a bank may bid on: one four-eyes request can switch several (portal-api institution.set_products). */
import { describe, it, expect, vi } from "vitest";
import { makeHandler, buildRequest } from "../institutions.js";
import { describeChange, snapshot } from "../_lib/change.js";
import { res, fakeAdmin, staffOk } from "./admin-harness.js";

const INST = "33333333-3333-4333-8333-333333333333";
const H = { authorization: "Bearer staff-token" };
const base = { op: "institution.set_products", institution_id: INST, institution_name: "ABSA",
  enable: ["personal_loan", "home_loan"], disable: ["deposit"], reason: "Agreed in the pilot terms" };
const list = [
  { code: "home_loan", label: "Home Loan", active: true, enabled: false, live_offers: 0 },
  { code: "personal_loan", label: "Personal Loan", active: true, enabled: false, live_offers: 0 },
  { code: "deposit", label: "Deposit", active: true, enabled: true, live_offers: 2 },
  { code: "old_loan", label: "Old Loan", active: false, enabled: false, live_offers: 0 },
];
const portal = () => vi.fn(async (_p: string, body: any) => {
  if (body.op === "institution.products") return list;
  throw new Error(`unexpected ${body.op}`);
});

describe("bank products (portal admin site)", () => {
  it("builds one request for several products, in a fixed order", () => {
    const r = buildRequest(base);
    expect(r).toMatchObject({ key: `${INST}:products`, label: "ABSA: 2 on, 1 off",
      args: { institution_id: INST, enable: ["home_loan", "personal_loan"], disable: ["deposit"], reason: base.reason } });
  });

  it.each([{ enable: [], disable: [] }, { enable: ["deposit"] }, { enable: "home_loan" }, { enable: ["Home Loan"] },
    { enable: [1] }, { reason: "short" }, { institution_id: "x" }])("refuses %j", (over) => {
    expect(() => buildRequest({ ...base, ...over })).toThrow();
  });

  it("shows each product now and after, and what happens to live offers", async () => {
    const { change } = await describeChange(base.op, buildRequest(base).args, portal() as any, "tok");
    expect(change.rows.slice(0, 3)).toEqual([
      { field: "Home Loan", before: "Off", after: "On" }, { field: "Personal Loan", before: "Off", after: "On" },
      { field: "Deposit", before: "On", after: "Off" }]);
    expect(change.rows[3]!.after).toContain("Stay open");
  });

  it("the snapshot holds only the products asked about, so other changes don't block approval", async () => {
    const s = await snapshot(base.op, { ...base, enable: ["home_loan"], disable: [] }, portal() as any, "tok");
    expect(s).toEqual({ products: [{ code: "home_loan", label: "Home Loan", active: true, enabled: false }] });
  });

  it.each([[["deposit"], [], "already on"], [[], ["home_loan"], "already off"], [["old_loan"], [], "no longer offered"],
    [["nope"], [], "not found"]])("refuses on=%j off=%j", async (enable, disable, msg) => {
    await expect(describeChange(base.op, { ...base, enable, disable }, portal() as any, "tok")).rejects.toThrow(msg as string);
  });

  it("stores the request in the admin DB and only reads the portal", async () => {
    const db = fakeAdmin({ "api.change_request_create": { v: { id: "r1", status: "pending" } } }); const p = portal(); const r = res();
    await makeHandler({ requireStaff: staffOk(), withAdmin: db.withAdmin, portal: p as any })({ method: "POST", headers: H, body: { action: "request", ...base } }, r);
    expect(r.code).toBe(200);
    expect(db.calls[0]!.params!.slice(0, 2)).toEqual([base.op, `${INST}:products`]);
    expect(p.mock.calls.every((c) => c[0] === "query")).toBe(true);
  });

  it("view=products needs the read permission and a valid bank", async () => {
    const db = fakeAdmin(); const p = portal(); const r = res();
    const h = makeHandler({ requireStaff: staffOk(), withAdmin: db.withAdmin, portal: p as any });
    await h({ method: "GET", headers: H, query: { view: "products", institution_id: INST } } as any, r);
    expect(r.code).toBe(200); expect(r.body.products).toHaveLength(4);
    expect(db.calls[0]!.sql).toContain("api.require_permission('institutions.read')");
    const bad = res(); await h({ method: "GET", headers: H, query: { view: "products", institution_id: "x" } } as any, bad);
    expect(bad.code).toBe(400);
  });
});
