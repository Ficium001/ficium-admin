import { describe, it, expect, vi } from "vitest";
import { makeHandler, buildProvision } from "../applications.js";
import { PortalApiError } from "../_lib/portal-call.js";
import { res, fakeAdmin, staffOk, fakePortal } from "./admin-harness.js";

const APP = "55555555-5555-4555-8555-555555555555";
const CR = "77777777-7777-4777-8777-777777777777";
const H = { authorization: "Bearer staff-token" };
const post = (b: Record<string, unknown>) => ({ method: "POST", headers: H, body: b });
const ADMINS = [{ name: "Ada Lovelace", email: "ada@zzbank.mu" }, { name: "Grace Hopper", email: "grace@zzbank.mu" }];
const prov = { request_id: APP, reference: "AB12CD34EF", institution_name: "ZZ Bank", contract_reference: "MSA-2026-014",
  portal_slug: "zz-bank",
  deployment_model: "saas", reason: "Contract signed on 12 Nov, licence checked", admins: ADMINS };
const OPEN = [{ request_id: APP, status: "approved", institution_name: "ZZ Bank", contact_name: "Ada Lovelace", contact_email: "ada@zzbank.mu" }];
const port = (command: (c: any) => unknown = () => ({})) => fakePortal({ "access_requests.list": OPEN }, command);
const handler = (db: any, portal: any = port()) =>
  ({ h: makeHandler({ requireStaff: staffOk(), withAdmin: db.withAdmin, portal }), portal });

describe("/api/applications (portal admin site)", () => {
  it("GET checks applications.read in the admin DB before asking portal-api", async () => {
    const db = fakeAdmin({ "api.change_request_list": { v: [{ id: CR }] } });
    const { h, portal } = handler(db, vi.fn(async () => [{ request_id: APP }]));
    const r = res();
    await h({ method: "GET", headers: H }, r);
    expect(r.code).toBe(200);
    expect(r.body).toEqual({ applications: [{ request_id: APP }], requests: [{ id: CR }] });
    expect(db.calls[0]!.sql).toContain("api.require_permission('applications.read')");
    expect(portal).toHaveBeenCalledWith("query", { op: "access_requests.list", args: { status: "open" } }, "staff-token");
  });

  it("GET without the permission never reaches portal-api", async () => {
    const db = fakeAdmin({}, { match: "require_permission", err: { code: "42501", message: "permission denied: applications.read" } });
    const { h, portal } = handler(db); const r = res();
    await h({ method: "GET", headers: H }, r);
    expect(r.code).toBe(403); expect(portal).not.toHaveBeenCalled();
  });

  it("GET refuses a filter that would show unconfirmed applications", async () => {
    const db = fakeAdmin(); const { h, portal } = handler(db); const r = res();
    await h({ method: "GET", headers: H, query: { status: "unverified" } } as any, r);
    expect(r.code).toBe(400); expect(portal).not.toHaveBeenCalled();
  });

  it("review: one person, prepared in the admin DB, applied by portal-api, recorded in one transaction", async () => {
    const cmd = { op: "access_request.review", command_id: CR, maker_sub: "s", args: { request_id: APP, status: "in_review" } };
    const db = fakeAdmin({ "api.application_review_prepare": { v: cmd } });
    const { h, portal } = handler(db, vi.fn(async () => ({ status: "in_review" })));
    const r = res();
    await h(post({ action: "review", request_id: APP, reference: "ab12cd34ef", status: "in_review" }), r);
    expect(r.code).toBe(200);
    expect(db.calls[0]!.params).toEqual([APP, "AB12CD34EF", "in_review", null]);
    expect(portal).toHaveBeenCalledWith("commands", cmd, "staff-token");
    expect(db.sessions).toHaveLength(1);
    expect(db.calls.map((c) => c.sql.match(/api\.\w+/)?.[0])).toEqual(["api.application_review_prepare", "api.application_review_record_result"]);
  });

  it.each([
    [{ status: "provisioned" }, "status must be"],
    [{ status: "rejected", note: "no" }, "10 characters"],
    [{ status: "info_requested" }, "10 characters"],
    [{ reference: "x" }, "reference"],
    [{ request_id: "nope" }, "request_id"],
  ])("review rejects %j before touching either database", async (over, msg) => {
    const db = fakeAdmin(); const { h, portal } = handler(db); const r = res();
    await h(post({ action: "review", request_id: APP, reference: "AB12CD34EF", status: "in_review", ...over }), r);
    expect(r.code).toBe(400); expect(r.body.error).toContain(msg);
    expect(db.calls).toHaveLength(0); expect(portal).not.toHaveBeenCalled();
  });

  it("a portal refusal of a review rolls back and is not recorded", async () => {
    const db = fakeAdmin({ "api.application_review_prepare": { v: { command_id: CR } } });
    const p = vi.fn(async () => { throw new PortalApiError(409, "invalid_transition", "An application that is rejected cannot become approved."); });
    const { h } = handler(db, p); const r = res();
    await h(post({ action: "review", request_id: APP, reference: "AB12CD34EF", status: "approved" }), r);
    expect(r.code).toBe(409);
    expect(db.calls.some((c) => c.sql.includes("record_result"))).toBe(false);
  });

  it("provision_request is only stored in the admin DB as a four-eyes request", async () => {
    const db = fakeAdmin({ "api.change_request_create": { v: { id: CR, status: "pending" } } });
    const { h, portal } = handler(db); const r = res();
    await h(post({ action: "provision_request", ...prov }), r);
    expect(r.code).toBe(200);
    const params = db.calls[0]!.params as any[];
    expect(params.slice(0, 5)).toEqual(["institution.provision", APP, "ZZ Bank (AB12CD34EF)",
      { request_id: APP, contract_reference: "MSA-2026-014", deployment_model: "saas", portal_slug: "zz-bank", admins: ADMINS }, prov.reason]);
    expect(params[6].rows).toContainEqual({ field: "Administrator (primary)", before: null, after: "Ada Lovelace (ada@zzbank.mu)" });
    expect(params[6].rows).toContainEqual({ field: "Administrator", before: null, after: "Grace Hopper (grace@zzbank.mu)" });
    expect(params[6].rows).toContainEqual({ field: "Application", before: "Approved, awaiting contract", after: "Provisioned" });
    expect(portal.mock.calls.every((c: any[]) => c[0] === "query")).toBe(true);
  });

  it("provision_request refuses an application that is not approved", async () => {
    const db = fakeAdmin();
    const { h } = handler(db, fakePortal({ "access_requests.list": [{ ...OPEN[0], status: "in_review" }] })); const r = res();
    await h(post({ action: "provision_request", ...prov }), r);
    expect(r.code).toBe(400); expect(db.withAdmin).not.toHaveBeenCalled();
  });

  it.each([
    [{ contract_reference: "" }, "contract"],
    [{ portal_slug: "admin--x" }, "sign-in address"],
    [{ portal_slug: "" }, "sign-in address"],
    [{ deployment_model: "cloud" }, "deployment_model"],
    [{ reason: "short" }, "10 characters"],
  ])("provision_request rejects %j", (over, msg) => {
    expect(() => buildProvision({ ...prov, ...over })).toThrow(msg);
  });

  const APPROVE = (command: unknown) => fakeAdmin({ "api.change_request_approve": { v: { command } },
    "api.change_request_record_result": { v: { id: CR, status: "approved" } } });
  const PROV = { op: "institution.provision", command_id: CR, maker_sub: "m", args: { request_id: APP } };
  const sent = (...emails: string[]) => ({ identity: "keycloak", invites: emails.map((email) => ({ email, email_sent: true })) });

  it("provision_approve applies through portal-api, records it, and reports the invites portal-api sent", async () => {
    const db = APPROVE(PROV);
    const result = { institution_id: "i", admin_email: "ada@zzbank.mu", ...sent("ada@zzbank.mu") };
    const { h, portal } = handler(db, port(() => result));
    const r = res();
    await h(post({ action: "provision_approve", id: CR, version: 1 }), r);
    expect(r.code).toBe(200);
    expect(portal).toHaveBeenCalledWith("commands", PROV, "staff-token");
    expect(portal.mock.calls.filter((c: any[]) => c[0] === "commands")).toHaveLength(1);   // nobody else asked
    expect(r.body).toEqual({ request: { id: CR, status: "approved" }, provisioned: result,
      invite: { email: "ada@zzbank.mu", email_sent: true }, invites: [{ email: "ada@zzbank.mu", email_sent: true }] });
  });

  it("provision_approve reports every administrator, a failed email as re-sendable", async () => {
    const result = { institution_id: "i", identity: "keycloak",
      admins: [{ email: "ada@zzbank.mu" }, { email: "grace@zzbank.mu" }],
      invites: [{ email: "ada@zzbank.mu", email_sent: true }, { email: "grace@zzbank.mu", email_sent: false, error: "email_not_sent" }] };
    const { h } = handler(APPROVE(PROV), port(() => result)); const r = res();
    await h(post({ action: "provision_approve", id: CR, version: 1 }), r);
    expect(r.code).toBe(200);
    expect(r.body.invites[0]).toEqual({ email: "ada@zzbank.mu", email_sent: true });
    expect(r.body.invites[1].email).toBe("grace@zzbank.mu");
    expect(r.body.invites[1].error).toContain("Re-send");
  });

  it("an administrator portal-api did not report is shown as not sent, not assumed sent", async () => {
    const result = { admins: [{ email: "ada@zzbank.mu" }, { email: "grace@zzbank.mu" }], ...sent("ada@zzbank.mu") };
    const { h } = handler(APPROVE(PROV), port(() => result)); const r = res();
    await h(post({ action: "provision_approve", id: CR, version: 1 }), r);
    expect(r.body.invites[1]).toEqual({ email: "grace@zzbank.mu", error: expect.stringContaining("Re-send") });
  });

  it.each([
    [{ admins: undefined }, "List 2 to 10"],
    [{ admins: [ADMINS[0]] }, "List 2 to 10"],
    [{ admins: Array.from({ length: 11 }, (_, i) => ({ name: `Person ${i}`, email: `p${i}@zz.mu` })) }, "List 2 to 10"],
    [{ admins: [ADMINS[0], { name: "G", email: "g@zz.mu" }] }, "Administrator 2: name"],
    [{ admins: [ADMINS[0], { name: "Grace Hopper", email: "nope" }] }, "Administrator 2: email"],
    [{ admins: [ADMINS[0], { name: "Ada Again", email: "ADA@zzbank.mu" }] }, "different person"],
    [{ admins: "ada@zzbank.mu" }, "List 2 to 10"],
  ])("provision_request checks the administrators %j", (over, msg) => {
    expect(() => buildProvision({ ...prov, ...over })).toThrow(msg);
  });

  it("provision_request trims and lower-cases the administrators, first is listed first", () => {
    const r = buildProvision({ ...prov, admins: [
      { name: " Ada Lovelace ", email: "Ada@ZZBank.mu" }, { name: "Alan Turing", email: " ALAN@zzbank.mu" },
      { name: "Grace Hopper", email: "grace@zzbank.mu" }] });
    expect(r.args.admins).toEqual([{ name: "Ada Lovelace", email: "ada@zzbank.mu" },
      { name: "Alan Turing", email: "alan@zzbank.mu" }, { name: "Grace Hopper", email: "grace@zzbank.mu" }]);
  });

  it("provision_approve reports every created administrator", async () => {
    const three = ["ada@zzbank.mu", "alan@zzbank.mu", "grace@zzbank.mu"];
    const { h } = handler(APPROVE(PROV), port(() => ({ admins: three.map((email) => ({ email })), ...sent(...three) })));
    const r = res();
    await h(post({ action: "provision_approve", id: CR, version: 1 }), r);
    expect(r.body.invites).toEqual(three.map((email) => ({ email, email_sent: true })));
  });

  it("provision_approve refuses a change request that is not a provisioning (and sends nothing)", async () => {
    const db = fakeAdmin({ "api.change_request_approve": { v: { command: { op: "institution.suspend" } } } });
    const { h, portal } = handler(db); const r = res();
    await h(post({ action: "provision_approve", id: CR, version: 1 }), r);
    expect(r.code).toBe(400); expect(portal).not.toHaveBeenCalled();
  });

  it("a portal refusal of provisioning (e.g. email in use) is surfaced and nothing is recorded", async () => {
    const db = fakeAdmin({ "api.change_request_approve": { v: { command: { op: "institution.provision", args: { request_id: APP } } } } });
    const p = port(() => { throw new PortalApiError(409, "email_in_use", "That contact email already has a portal account."); });
    const { h } = handler(db, p); const r = res();
    await h(post({ action: "provision_approve", id: CR, version: 1 }), r);
    expect(r.code).toBe(409);
    expect(db.calls.some((c) => c.sql.includes("record_result"))).toBe(false);
  });

  describe("resend_invite (portal-api owns bank logins, Keycloak)", () => {
    const INST = "88888888-8888-4888-8888-888888888888";

    it("needs applications.review and goes to portal-api institution.resend_invite", async () => {
      const db = fakeAdmin();
      const p = port((c) => { expect(c.op).toBe("institution.resend_invite"); return { email_sent: true }; });
      const { h, portal } = handler(db, p); const r = res();
      await h(post({ action: "resend_invite", email: "Ada@ZZBank.mu", institution_id: INST }), r);
      expect(r.code).toBe(200);
      expect(r.body).toEqual({ invite: { email_sent: true } });
      expect(portal).toHaveBeenCalledWith("commands",
        expect.objectContaining({ op: "institution.resend_invite", args: { institution_id: INST, email: "ada@zzbank.mu" } }), "staff-token");
      expect(db.calls[0]!.sql).toContain("api.require_permission('applications.review')");
    });

    it("needs the bank", async () => {
      const { h, portal } = handler(fakeAdmin()); const r = res();
      await h(post({ action: "resend_invite", email: "ada@zzbank.mu" }), r);
      expect(r.code).toBe(400); expect(portal).not.toHaveBeenCalled();
    });

    it("surfaces portal-api's refusal (e.g. already active)", async () => {
      const p = port(() => { throw new PortalApiError(409, "already_active", "That person has already set a password."); });
      const { h } = handler(fakeAdmin(), p); const r = res();
      await h(post({ action: "resend_invite", email: "ada@zzbank.mu", institution_id: INST }), r);
      expect(r.code).toBe(409); expect(r.body.error).toContain("already set a password");
    });
  });
});
