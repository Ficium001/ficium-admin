import { describe, it, expect, vi } from "vitest";
import { makeHandler, buildRequest } from "../institutions.js";
import { PortalApiError } from "../_lib/portal-call.js";
import { res, fakeAdmin, staffOk, fakePortal } from "./admin-harness.js";

const INST = "33333333-3333-4333-8333-333333333333";
const REQ = "55555555-5555-4555-8555-555555555555";
const H = { authorization: "Bearer staff-token" };
const post = (b: Record<string, unknown>) => ({ method: "POST", headers: H, body: b });
const MCB = { institution_id: INST, name: "MCB", approved: false, suspended_at: null, active_members: 0,
  entitlements: [{ module_code: "AUTOBID", status: "trial", plan_tier: "trial", valid_to: null }] };
const portal = (answer: unknown = { ok: true }, inst: unknown = MCB) => fakePortal({ "institutions.list": [inst] }, () => answer);
const base = { op: "institution.approve", institution_id: INST, institution_name: "MCB", reason: "Licence verified with the FSC" };

describe("/api/institutions (portal admin site)", () => {
  it("GET reads requests from the admin DB and banks + catalogue from portal-api", async () => {
    const db = fakeAdmin({ "api.change_request_list": { v: [{ id: REQ, created_at: "2026-10-27" }] } });
    const p = vi.fn(async (_path: string, body: any) => (body.op === "institutions.list" ? [{ name: "MCB" }] : [{ module_code: "AUTOBID" }]));
    const r = res();
    await makeHandler({ requireStaff: staffOk(), withAdmin: db.withAdmin, portal: p as any })({ method: "GET", headers: H }, r);
    expect(r.code).toBe(200);
    expect(r.body.institutions).toEqual([{ name: "MCB" }]);
    expect(r.body.catalog).toEqual([{ module_code: "AUTOBID" }]);
    expect(p).toHaveBeenCalledWith("query", { op: "institutions.list", args: {} }, "staff-token");
    expect(db.calls[0]!.sql).toContain("api.require_permission('institutions.read')");
  });

  it("GET refuses before asking portal-api when the admin lacks institutions.read", async () => {
    const db = fakeAdmin({}, { match: "require_permission", err: { code: "42501", message: "permission denied: institutions.read" } });
    const p = vi.fn(); const r = res();
    await makeHandler({ requireStaff: staffOk(), withAdmin: db.withAdmin, portal: p as any })({ method: "GET", headers: H }, r);
    expect(r.code).toBe(403); expect(p).not.toHaveBeenCalled();
  });

  it("view=groups returns the read-only role templates", async () => {
    const db = fakeAdmin(); const p = vi.fn(async () => [{ slug: "bank_officer" }]); const r = res();
    await makeHandler({ requireStaff: staffOk(), withAdmin: db.withAdmin, portal: p as any })({ method: "GET", headers: H, query: { view: "groups" } } as any, r);
    expect(r.code).toBe(200); expect(r.body.groups).toEqual([{ slug: "bank_officer" }]);
    expect(p).toHaveBeenCalledWith("query", { op: "groups.list", args: {} }, "staff-token");
  });

  it("a request freezes the bank's current state and the change; portal-api is only read", async () => {
    const db = fakeAdmin({ "api.change_request_create": { v: { id: REQ, status: "pending" } } }); const p = portal(); const r = res();
    await makeHandler({ requireStaff: staffOk(), withAdmin: db.withAdmin, portal: p })(post({ action: "request", ...base }), r);
    expect(r.code).toBe(200);
    expect(db.calls[0]!.params).toEqual(["institution.approve", INST, "MCB", { institution_id: INST }, base.reason,
      { status: "Not yet approved" },
      { rows: [{ field: "Status", before: "Not yet approved", after: "Active" }], described: true }]);
    expect(p.mock.calls.every((c) => c[0] === "query")).toBe(true);
  });

  it("an entitlement change shows the module as it is now next to what it will be", async () => {
    const db = fakeAdmin({ "api.change_request_create": { v: { id: REQ } } }); const r = res();
    await makeHandler({ requireStaff: staffOk(), withAdmin: db.withAdmin, portal: portal() })(
      post({ action: "request", ...base, op: "entitlement.set", module_code: "AUTOBID", status: "active", plan_tier: "professional" }), r);
    expect(r.code).toBe(200);
    const [, , , , , before, change] = db.calls[0]!.params as any[];
    expect(before).toEqual({ exists: true, status: "trial", plan_tier: "trial", valid_to: null });
    expect(change.rows).toEqual([
      { field: "Module", before: "AUTOBID", after: "AUTOBID" },
      { field: "Status", before: "Trial", after: "Active" },
      { field: "Plan", before: "Trial", after: "Professional" },
      { field: "Valid until", before: "No end date", after: "No end date" },
    ]);
  });

  it("a module in every package can't be changed for one bank, and nobody is asked to approve it", async () => {
    const db = fakeAdmin(); const r = res();
    const p = fakePortal({ "institutions.list": [MCB], "entitlements.catalog": [{ module_code: "DEALS", name: "Deals", in_every_package: true }] });
    await makeHandler({ requireStaff: staffOk(), withAdmin: db.withAdmin, portal: p })(
      post({ action: "request", ...base, op: "entitlement.set", module_code: "DEALS", status: "suspended" }), r);
    expect(r.code).toBe(400);
    expect(r.body.error).toBe("Deals is in every package, so every bank already has it");
    expect(db.calls).toHaveLength(0);
  });

  it("approval is refused when the bank changed after the request (the DB compares the fresh read)", async () => {
    const command = { op: "institution.approve", command_id: REQ, maker_sub: "m", args: { institution_id: INST } };
    const db = fakeAdmin({ "api.change_request_approve": { v: { command } } },
      { match: "confirm_unchanged", err: { code: "FC409", message: "CHANGED_SINCE_REQUEST: this record changed after the request was made. Reject it and ask again" } });
    const p = portal(); const r = res();
    await makeHandler({ requireStaff: staffOk(), withAdmin: db.withAdmin, portal: p })(post({ action: "approve", id: REQ, version: 1 }), r);
    expect(r.code).toBe(409); expect(r.body.error).toMatch(/^this record changed/);
    expect(db.calls.find((c) => c.sql.includes("confirm_unchanged"))!.params).toEqual([REQ, { status: "Not yet approved" }]);
    expect(p.mock.calls.some((c) => c[0] === "commands")).toBe(false);
  });

  it("approve sends the stored command to portal-api and records the result in one transaction", async () => {
    const command = { op: "institution.approve", command_id: REQ, maker_sub: "m", args: { institution_id: INST } };
    const db = fakeAdmin({ "api.change_request_approve": { v: { command } }, "api.change_request_record_result": { v: { id: REQ, status: "approved" } } });
    const p = portal({ approved: true }); const r = res();
    await makeHandler({ requireStaff: staffOk(), withAdmin: db.withAdmin, portal: p })(post({ action: "approve", id: REQ, version: 1 }), r);
    expect(r.code).toBe(200);
    expect(p).toHaveBeenCalledWith("commands", command, "staff-token");
    expect(db.sessions).toHaveLength(1);
    expect(db.calls.map((c) => c.sql.match(/api\.\w+/)?.[0])).toEqual(["api.change_request_approve", "api.change_request_confirm_unchanged", "api.change_request_record_result"]);
  });

  it("a portal refusal surfaces and nothing is recorded as applied", async () => {
    const db = fakeAdmin({ "api.change_request_approve": { v: { command: { op: "institution.approve", args: { institution_id: INST } } } } });
    const p = fakePortal({ "institutions.list": [MCB] }, () => { throw new PortalApiError(409, "already_approved", "This bank is already approved."); });
    const r = res();
    await makeHandler({ requireStaff: staffOk(), withAdmin: db.withAdmin, portal: p })(post({ action: "approve", id: REQ, version: 1 }), r);
    expect(r.code).toBe(409); expect(r.body.error).toContain("already approved");
    expect(db.calls.some((c) => c.sql.includes("record_result"))).toBe(false);
  });

  it.each([
    [{ ...base, op: "institution.delete" }, "Unknown change"],
    [{ ...base, institution_id: "x" }, "institution_id"],
    [{ ...base, reason: "short" }, "10 characters"],
    [{ ...base, op: "entitlement.set", module_code: "autobid", status: "active" }, "module_code"],
    [{ ...base, op: "entitlement.set", module_code: "AUTOBID", status: "forever" }, "status"],
    [{ ...base, op: "entitlement.set", module_code: "AUTOBID", status: "active", valid_to: "2020-01-01" }, "future"],
  ])("rejects %j before touching either database", async (b, msg) => {
    const db = fakeAdmin(); const p = portal(); const r = res();
    await makeHandler({ requireStaff: staffOk(), withAdmin: db.withAdmin, portal: p })(post({ action: "request", ...b }), r);
    expect(r.code).toBe(400); expect(String(r.body.error)).toContain(msg);
    expect(db.withAdmin).not.toHaveBeenCalled(); expect(p).not.toHaveBeenCalled();
  });

  it("entitlement requests are keyed per bank and module, so two modules can be pending at once", () => {
    const a = buildRequest({ ...base, op: "entitlement.set", module_code: "AUTOBID", status: "trial", plan_tier: "trial" });
    expect(a.key).toBe(`${INST}:AUTOBID`);
    expect(a.args).toEqual({ institution_id: INST, module_code: "AUTOBID", status: "trial", plan_tier: "trial" });
    const s = buildRequest({ ...base, op: "institution.suspend" });
    expect(s.args).toEqual({ institution_id: INST, reason: base.reason });
  });

  it("set_answer_days takes 1 to 30 whole working days, one change at a time", () => {
    for (const answer_days of [undefined, 0, 31, 2.5, "5"]) {
      expect(() => buildRequest({ ...base, op: "institution.set_answer_days", answer_days })).toThrow("1 to 30");
    }
    const r = buildRequest({ ...base, op: "institution.set_answer_days", answer_days: 7 });
    expect(r.key).toBe(`${INST}:answer_days`);
    expect(r.args).toEqual({ institution_id: INST, answer_days: 7, reason: base.reason });
  });

  it("set_bid_disclosure takes named or anonymous only, keyed so it can't race itself", () => {
    expect(() => buildRequest({ ...base, op: "institution.set_bid_disclosure", bid_disclosure: "secret" })).toThrow("bid_disclosure");
    expect(() => buildRequest({ ...base, op: "institution.set_bid_disclosure" })).toThrow("bid_disclosure");
    const r = buildRequest({ ...base, op: "institution.set_bid_disclosure", bid_disclosure: "anonymous" });
    expect(r.key).toBe(`${INST}:bid_disclosure`);
    expect(r.args).toEqual({ institution_id: INST, bid_disclosure: "anonymous", reason: base.reason });
  });

  it("set_anonymous_bids is one switch for every bank, shown to the approver", async () => {
    expect(() => buildRequest({ op: "institution.set_anonymous_bids", allowed: "no", reason: base.reason })).toThrow("allowed");
    expect(() => buildRequest({ op: "institution.set_anonymous_bids", allowed: false, reason: "short" })).toThrow("10 characters");
    const db = fakeAdmin({ "api.change_request_create": { v: { id: REQ } } });
    const p = fakePortal({ "marketplace.settings": { anonymous_bids_allowed: true } } as any, () => ({}));
    const ask = async (allowed: boolean) => {
      const r = res();
      await makeHandler({ requireStaff: staffOk(), withAdmin: db.withAdmin, portal: p })(
        post({ action: "request", op: "institution.set_anonymous_bids", allowed, reason: base.reason }), r);
      return r;
    };
    expect((await ask(true)).body.error).toContain("already on");
    expect((await ask(false)).code).toBe(200);
    const made = db.calls.find((c) => c.sql.includes("change_request_create"))!;
    expect(made.params).toEqual(expect.arrayContaining(["every_bank:anonymous_bids", { anonymous_bids_allowed: true }]));
    expect(JSON.stringify(made.params)).toContain('"before":"On","after":"Off"');
  });

  it("the page still loads against a portal-api without the switch", async () => {
    const db = fakeAdmin({ "api.change_request_list": { v: [] } });
    const p = vi.fn(async (_: string, body: any) => { if (body.op === "marketplace.settings") throw new PortalApiError(400, "unknown_op", "x"); return []; });
    const r = res();
    await makeHandler({ requireStaff: staffOk(), withAdmin: db.withAdmin, portal: p as any })({ method: "GET", headers: H }, r);
    expect(r.code).toBe(200); expect(r.body.anonymous_bids).toBeNull();
  });

  it("invite_admin needs an email and a name, and is stored as a four-eyes request", async () => {
    expect(() => buildRequest({ ...base, op: "institution.invite_admin", email: "x", full_name: "MCB Ops" })).toThrow("email");
    expect(() => buildRequest({ ...base, op: "institution.invite_admin", email: "ops@mcb.mu", full_name: "" })).toThrow("full_name");
    const r = buildRequest({ ...base, op: "institution.invite_admin", email: " Ops@MCB.mu ", full_name: "MCB Ops" });
    expect(r.args).toEqual({ institution_id: INST, email: "ops@mcb.mu", full_name: "MCB Ops", reason: base.reason });
    expect(r.label).toBe("MCB: ops@mcb.mu");
  });

  it("approving invite_admin applies it and reports the email portal-api sent (Keycloak)", async () => {
    const command = { op: "institution.invite_admin", command_id: REQ, maker_sub: "m", args: { institution_id: INST } };
    const db = fakeAdmin({ "api.change_request_approve": { v: { command } }, "api.change_request_record_result": { v: { id: REQ } } });
    const p = portal({ admin_email: "ops@mcb.mu", identity: "keycloak", invites: [{ email: "ops@mcb.mu", email_sent: true }] });
    const r = res();
    await makeHandler({ requireStaff: staffOk(), withAdmin: db.withAdmin, portal: p })(post({ action: "approve", id: REQ, version: 1 }), r);
    expect(r.code).toBe(200);
    expect(r.body.invite).toEqual({ email_sent: true });
  });

  it("an invite portal-api did not report is shown as not sent", async () => {
    const command = { op: "institution.invite_admin", command_id: REQ, maker_sub: "m", args: { institution_id: INST } };
    const db = fakeAdmin({ "api.change_request_approve": { v: { command } }, "api.change_request_record_result": { v: { id: REQ } } });
    const r = res();
    await makeHandler({ requireStaff: staffOk(), withAdmin: db.withAdmin, portal: portal({ admin_email: "ops@mcb.mu" }) })(
      post({ action: "approve", id: REQ, version: 1 }), r);
    expect(r.code).toBe(200);
    expect(r.body.invite).toEqual({ error: "portal-api reported no invitation" });
  });

  it("other approvals carry no invitation", async () => {
    const command = { op: "institution.approve", command_id: REQ, maker_sub: "m", args: { institution_id: INST } };
    const db = fakeAdmin({ "api.change_request_approve": { v: { command } }, "api.change_request_record_result": { v: { id: REQ } } });
    const r = res();
    await makeHandler({ requireStaff: staffOk(), withAdmin: db.withAdmin, portal: portal() })(post({ action: "approve", id: REQ, version: 1 }), r);
    expect(r.code).toBe(200); expect(r.body.invite).toBeUndefined();
  });
});

describe("institution.move_to_own_realm (ADR 0009)", () => {
  const base = { institution_id: "98510795-e46e-44f1-877e-288ec6d1e15c", institution_name: "ABSA (MAURITIUS)",
                 reason: "Own sign-in rules before go-live" };
  it("carries the bank's sign-in address, lower-cased", () => {
    const r = buildRequest({ ...base, op: "institution.move_to_own_realm", portal_slug: "ABSA" });
    expect(r.args).toEqual({ institution_id: base.institution_id, portal_slug: "absa", reason: base.reason });
    expect(r.label).toBe("ABSA (MAURITIUS): absa");
  });
  it("refuses an address that can't be a hostname", () => {
    for (const s of ["", "ab", "1bank", "a--b", "bank-", "b@nk"]) {
      expect(() => buildRequest({ ...base, op: "institution.move_to_own_realm", portal_slug: s })).toThrow("sign-in address");
    }
  });
});
