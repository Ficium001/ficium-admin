/**
 * Ficium locks a bank's four-eyes control on (portal-api db/109): four-eyes in the admin DB,
 * the change shows the control as it is now, and the bank's other changes are not held up.
 */
import { describe, it, expect, vi } from "vitest";
import { makeHandler, buildRequest } from "../institutions.js";
import { describeChange, snapshot } from "../_lib/change.js";
import { res, fakeAdmin, staffOk } from "./admin-harness.js";

const INST = "33333333-3333-4333-8333-333333333333";
const H = { authorization: "Bearer staff-token" };
const base = { op: "four_eyes.lock", institution_id: INST, institution_name: "MCB",
  category: "bid.submit", reason: "Pilot agreement requires dual control on bids" };

const control = (over: Record<string, unknown> = {}) => ({
  category: "bid.submit", label: "Submit a bid", screen: "Marketplace", sort_order: 1,
  platform_locked: false, platform_reason: null, ficium_locked: false, ficium_reason: null,
  ficium_locked_at: null, enabled: true, ...over,
});
const portalWith = (rows: unknown[]) => vi.fn(async (_p: string, body: any) => {
  if (body.op === "four_eyes.controls") return rows;
  throw new Error(`unexpected ${body.op}`);
});

describe("four-eyes locks (portal admin site)", () => {
  it("builds a request keyed per control, so other bank changes are not held up", () => {
    const r = buildRequest(base);
    expect(r.key).toBe(`${INST}:four_eyes:bid.submit`);
    expect(r.args).toEqual({ institution_id: INST, category: "bid.submit", reason: base.reason });
    expect(r.label).toBe("MCB: lock bid.submit");
    expect(buildRequest({ ...base, op: "four_eyes.unlock" }).label).toBe("MCB: unlock bid.submit");
  });

  it.each(["", "BID.SUBMIT", "four_eyes.disable", "bid", "bid.submit; drop"])("refuses category %j", (category) => {
    expect(() => buildRequest({ ...base, category })).toThrow("category");
  });

  it("the change shows the control as it is now and what Ficium's lock does", async () => {
    const { before, change } = await describeChange("four_eyes.lock", { institution_id: INST, category: "bid.submit" },
      portalWith([control({ enabled: false })]) as any, "tok");
    expect(before).toEqual({ label: "Submit a bid", screen: "Marketplace", ficium_locked: false, enabled: false });
    expect(change.rows[1]).toEqual({ field: "Four-eyes", before: "Bank's choice (now off)", after: "Locked on by Ficium" });
  });

  it("refuses to lock twice, unlock what isn't locked, or touch a platform lock", async () => {
    const args = { institution_id: INST, category: "bid.submit" };
    await expect(describeChange("four_eyes.lock", args, portalWith([control({ ficium_locked: true })]) as any, "tok"))
      .rejects.toThrow("already locked");
    await expect(describeChange("four_eyes.unlock", args, portalWith([control()]) as any, "tok"))
      .rejects.toThrow("isn't locked");
    await expect(snapshot("four_eyes.lock", args, portalWith([control({ platform_locked: true })]) as any, "tok"))
      .rejects.toThrow("every bank");
    await expect(snapshot("four_eyes.lock", { ...args, category: "nope.nope" }, portalWith([control()]) as any, "tok"))
      .rejects.toThrow("not found");
  });

  it("a lock request is stored four-eyes in the admin DB; portal-api is only read", async () => {
    const db = fakeAdmin({ "api.change_request_create": { v: { id: "r1", status: "pending" } } });
    const p = portalWith([control()]); const r = res();
    await makeHandler({ requireStaff: staffOk(), withAdmin: db.withAdmin, portal: p as any })(
      { method: "POST", headers: H, body: { action: "request", ...base } }, r);
    expect(r.code).toBe(200);
    expect(db.calls[0]!.params![0]).toBe("four_eyes.lock");
    expect(p.mock.calls.every((c) => c[0] === "query")).toBe(true);
  });

  it("view=controls reads one bank's controls, after the admin-DB permission check", async () => {
    const db = fakeAdmin(); const p = portalWith([control()]); const r = res();
    await makeHandler({ requireStaff: staffOk(), withAdmin: db.withAdmin, portal: p as any })(
      { method: "GET", headers: H, query: { view: "controls", institution_id: INST } } as any, r);
    expect(r.code).toBe(200);
    expect(r.body.controls[0].category).toBe("bid.submit");
    expect(p).toHaveBeenCalledWith("query", { op: "four_eyes.controls", args: { institution_id: INST } }, "staff-token");
    expect(db.calls[0]!.sql).toContain("api.require_permission('institutions.read')");
  });

  it("view=controls needs a valid bank id", async () => {
    const db = fakeAdmin(); const p = vi.fn(); const r = res();
    await makeHandler({ requireStaff: staffOk(), withAdmin: db.withAdmin, portal: p as any })(
      { method: "GET", headers: H, query: { view: "controls", institution_id: "x" } } as any, r);
    expect(r.code).toBe(400); expect(p).not.toHaveBeenCalled();
  });

  it("lists four_eyes.* requests with the bank's other requests", async () => {
    const db = fakeAdmin({ "api.change_request_list": { v: [] } });
    const p = vi.fn(async () => []); const r = res();
    await makeHandler({ requireStaff: staffOk(), withAdmin: db.withAdmin, portal: p as any })({ method: "GET", headers: H }, r);
    expect(db.calls.some((c) => c.sql.includes("'four_eyes.'"))).toBe(true);
  });
});
