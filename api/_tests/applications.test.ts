import { describe, it, expect, vi } from "vitest";
import { makeHandler, buildProvision } from "../applications.js";
import { PortalApiError } from "../_lib/portal-api.js";
import { InviteError } from "../_lib/institution-invite.js";
import { res, fakeAdmin, staffOk, fakePortal } from "./admin-harness.js";

const APP = "55555555-5555-4555-8555-555555555555";
const CR = "77777777-7777-4777-8777-777777777777";
const H = { authorization: "Bearer staff-token" };
const post = (b: Record<string, unknown>) => ({ method: "POST", headers: H, body: b });
const ADMINS = [{ name: "Ada Lovelace", email: "ada@zzbank.mu" }, { name: "Grace Hopper", email: "grace@zzbank.mu" }];
const prov = { request_id: APP, reference: "AB12CD34EF", institution_name: "ZZ Bank", contract_reference: "MSA-2026-014",
  deployment_model: "saas", reason: "Contract signed on 12 Nov, licence checked", admins: ADMINS };
const OPEN = [{ request_id: APP, status: "approved", institution_name: "ZZ Bank", contact_name: "Ada Lovelace", contact_email: "ada@zzbank.mu" }];
const port = (command: (c: any) => unknown = () => ({})) => fakePortal({ "access_requests.list": OPEN }, command);
const handler = (db: any, portal: any = port(), invite: any = vi.fn(async () => ({ email_sent: true }))) =>
  ({ h: makeHandler({ requireStaff: staffOk(), withAdmin: db.withAdmin, portal, invite }), portal, invite });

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
    const { h, portal, invite } = handler(db); const r = res();
    await h(post({ action: "provision_request", ...prov }), r);
    expect(r.code).toBe(200);
    const params = db.calls[0]!.params as any[];
    expect(params.slice(0, 5)).toEqual(["institution.provision", APP, "ZZ Bank (AB12CD34EF)",
      { request_id: APP, contract_reference: "MSA-2026-014", deployment_model: "saas", admins: ADMINS }, prov.reason]);
    expect(params[6].rows).toContainEqual({ field: "Administrator (primary)", before: null, after: "Ada Lovelace (ada@zzbank.mu)" });
    expect(params[6].rows).toContainEqual({ field: "Administrator", before: null, after: "Grace Hopper (grace@zzbank.mu)" });
    expect(params[6].rows).toContainEqual({ field: "Application", before: "Approved, awaiting contract", after: "Provisioned" });
    expect(portal.mock.calls.every((c: any[]) => c[0] === "query")).toBe(true); expect(invite).not.toHaveBeenCalled();
  });

  it("provision_request refuses an application that is not approved", async () => {
    const db = fakeAdmin();
    const { h } = handler(db, fakePortal({ "access_requests.list": [{ ...OPEN[0], status: "in_review" }] })); const r = res();
    await h(post({ action: "provision_request", ...prov }), r);
    expect(r.code).toBe(400); expect(db.withAdmin).not.toHaveBeenCalled();
  });

  it.each([
    [{ contract_reference: "" }, "contract"],
    [{ deployment_model: "cloud" }, "deployment_model"],
    [{ reason: "short" }, "10 characters"],
  ])("provision_request rejects %j", (over, msg) => {
    expect(() => buildProvision({ ...prov, ...over })).toThrow(msg);
  });

  it("provision_approve applies through portal-api, records it, then invites the new admin", async () => {
    const command = { op: "institution.provision", command_id: CR, maker_sub: "m", args: { request_id: APP } };
    const db = fakeAdmin({ "api.change_request_approve": { v: { command } }, "api.change_request_record_result": { v: { id: CR, status: "approved" } } });
    const result = { institution_id: "i", admin_email: "ada@zzbank.mu" };
    const { h, portal, invite } = handler(db, port(() => result));
    const r = res();
    await h(post({ action: "provision_approve", id: CR, version: 1 }), r);
    expect(r.code).toBe(200);
    expect(portal).toHaveBeenCalledWith("commands", command, "staff-token");
    expect(invite).toHaveBeenCalledWith("Bearer staff-token", "ada@zzbank.mu");
    expect(r.body).toEqual({ request: { id: CR, status: "approved" }, provisioned: result,
      invite: { email: "ada@zzbank.mu", email_sent: true }, invites: [{ email: "ada@zzbank.mu", email_sent: true }] });
  });

  it("provision_approve invites BOTH administrators (user changes are four-eyes)", async () => {
    const command = { op: "institution.provision", command_id: CR, args: { request_id: APP } };
    const db = fakeAdmin({ "api.change_request_approve": { v: { command } }, "api.change_request_record_result": { v: { id: CR } } });
    const result = { institution_id: "i", admin_email: "ada@zzbank.mu",
      admins: [{ email: "ada@zzbank.mu", primary: true }, { email: "grace@zzbank.mu", primary: false }] };
    const { h, invite } = handler(db, port(() => result));
    const r = res();
    await h(post({ action: "provision_approve", id: CR, version: 1 }), r);
    expect(invite.mock.calls.map((c: any[]) => c[1])).toEqual(["ada@zzbank.mu", "grace@zzbank.mu"]);
    expect(r.body.invites).toHaveLength(2);
  });

  it("one failed invite does not stop the other", async () => {
    const db = fakeAdmin({ "api.change_request_approve": { v: { command: { op: "institution.provision", args: { request_id: APP } } } }, "api.change_request_record_result": { v: { id: CR } } });
    const inv = vi.fn(async (_a: string, email: string) => {
      if (email === "ada@zzbank.mu") throw new InviteError(502, "not sent");
      return { email_sent: true };
    });
    const { h } = handler(db, port(() => ({ admins: [{ email: "ada@zzbank.mu" }, { email: "grace@zzbank.mu" }] })), inv);
    const r = res();
    await h(post({ action: "provision_approve", id: CR, version: 1 }), r);
    expect(r.body.invites).toEqual([{ email: "ada@zzbank.mu", error: "not sent" }, { email: "grace@zzbank.mu", email_sent: true }]);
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

  it("provision_approve invites every created administrator", async () => {
    const db = fakeAdmin({ "api.change_request_approve": { v: { command: { op: "institution.provision", args: { request_id: APP } } } }, "api.change_request_record_result": { v: { id: CR } } });
    const three = ["ada@zzbank.mu", "alan@zzbank.mu", "grace@zzbank.mu"];
    const inv = vi.fn(async () => ({ email_sent: true }));
    const { h } = handler(db, port(() => ({ admins: three.map((email) => ({ email })) })), inv);
    const r = res();
    await h(post({ action: "provision_approve", id: CR, version: 1 }), r);
    expect(inv.mock.calls.map((c: any[]) => c[1])).toEqual(three);
    expect(r.body.invites).toHaveLength(3);
  });

  it("an invite failure after provisioning is reported, not hidden, and does not undo the bank", async () => {
    const db = fakeAdmin({ "api.change_request_approve": { v: { command: { op: "institution.provision", args: { request_id: APP } } } }, "api.change_request_record_result": { v: { id: CR } } });
    const inv = vi.fn(async () => { throw new InviteError(502, "Couldn't reach the sign-in service. The invitation was not sent"); });
    const { h } = handler(db, port(() => ({ admin_email: "ada@zzbank.mu" })), inv);
    const r = res();
    await h(post({ action: "provision_approve", id: CR, version: 1 }), r);
    expect(r.code).toBe(200);
    expect(r.body.invite).toEqual({ email: "ada@zzbank.mu", error: "Couldn't reach the sign-in service. The invitation was not sent" });
    expect(db.calls.some((c) => c.sql.includes("record_result"))).toBe(true);
  });

  it("provision_approve refuses a change request that is not a provisioning (and sends nothing)", async () => {
    const db = fakeAdmin({ "api.change_request_approve": { v: { command: { op: "institution.suspend" } } } });
    const { h, portal, invite } = handler(db); const r = res();
    await h(post({ action: "provision_approve", id: CR, version: 1 }), r);
    expect(r.code).toBe(400); expect(portal).not.toHaveBeenCalled(); expect(invite).not.toHaveBeenCalled();
  });

  it("a portal refusal of provisioning (e.g. email in use) is surfaced and nothing is invited", async () => {
    const db = fakeAdmin({ "api.change_request_approve": { v: { command: { op: "institution.provision", args: { request_id: APP } } } } });
    const p = port(() => { throw new PortalApiError(409, "email_in_use", "That contact email already has a portal account."); });
    const { h, invite } = handler(db, p); const r = res();
    await h(post({ action: "provision_approve", id: CR, version: 1 }), r);
    expect(r.code).toBe(409); expect(invite).not.toHaveBeenCalled();
    expect(db.calls.some((c) => c.sql.includes("record_result"))).toBe(false);
  });

  it("resend_invite needs applications.review and forwards the caller's own token", async () => {
    const db = fakeAdmin(); const { h, invite } = handler(db); const r = res();
    await h(post({ action: "resend_invite", email: " Ada@ZZBank.mu " }), r);
    expect(r.code).toBe(200);
    expect(db.calls[0]!.sql).toContain("api.require_permission('applications.review')");
    expect(invite).toHaveBeenCalledWith("Bearer staff-token", "ada@zzbank.mu");
  });

  it("resend_invite surfaces ficium-auth's refusal", async () => {
    const db = fakeAdmin();
    const { h } = handler(db, undefined, vi.fn(async () => { throw new InviteError(409, "That account is already active."); }));
    const r = res();
    await h(post({ action: "resend_invite", email: "ada@zzbank.mu" }), r);
    expect(r.code).toBe(409); expect(r.body.error).toContain("already active");
  });

  describe("Keycloak mode (portal-api owns sign-in)", () => {
    const INST = "88888888-8888-4888-8888-888888888888";
    it("provision_approve reports the invites portal-api sent and never asks ficium-auth", async () => {
      const command = { op: "institution.provision", command_id: CR, maker_sub: "m", args: { request_id: APP } };
      const db = fakeAdmin({ "api.change_request_approve": { v: { command } }, "api.change_request_record_result": { v: { id: CR } } });
      const result = { institution_id: INST, identity: "keycloak",
        invites: [{ email: "ada@zzbank.mu", email_sent: true }, { email: "grace@zzbank.mu", email_sent: false, error: "email_not_sent" }] };
      const { h, invite } = handler(db, port(() => result)); const r = res();
      await h(post({ action: "provision_approve", id: CR, version: 1 }), r);
      expect(r.code).toBe(200);
      expect(invite).not.toHaveBeenCalled();
      expect(r.body.invites[0]).toEqual({ email: "ada@zzbank.mu", email_sent: true });
      expect(r.body.invites[1].email).toBe("grace@zzbank.mu");
      expect(r.body.invites[1].error).toContain("Re-send");
    });

    it("resend_invite goes to portal-api institution.resend_invite when the bank is known", async () => {
      const db = fakeAdmin();
      const p = port((c) => { expect(c.op).toBe("institution.resend_invite"); return { email_sent: true }; });
      const { h, portal, invite } = handler(db, p); const r = res();
      await h(post({ action: "resend_invite", email: "Ada@ZZBank.mu", institution_id: INST }), r);
      expect(r.code).toBe(200);
      expect(r.body).toEqual({ invite: { email_sent: true } });
      expect(portal).toHaveBeenCalledWith("commands",
        expect.objectContaining({ op: "institution.resend_invite", args: { institution_id: INST, email: "ada@zzbank.mu" } }), "staff-token");
      expect(invite).not.toHaveBeenCalled();
      expect(db.calls[0]!.sql).toContain("api.require_permission('applications.review')");
    });

    it("resend_invite falls back to ficium-auth when portal-api says sign-in is not Keycloak", async () => {
      const db = fakeAdmin();
      const p = port(() => { throw new PortalApiError(409, "identity_mode", "ficium-auth re-sends"); });
      const { h, invite } = handler(db, p); const r = res();
      await h(post({ action: "resend_invite", email: "ada@zzbank.mu", institution_id: INST }), r);
      expect(r.code).toBe(200);
      expect(invite).toHaveBeenCalledWith("Bearer staff-token", "ada@zzbank.mu");
    });

    it("resend_invite surfaces any other portal-api refusal (e.g. already active)", async () => {
      const db = fakeAdmin();
      const p = port(() => { throw new PortalApiError(409, "already_active", "That person has already set a password."); });
      const { h, invite } = handler(db, p); const r = res();
      await h(post({ action: "resend_invite", email: "ada@zzbank.mu", institution_id: INST }), r);
      expect(r.code).toBe(409); expect(r.body.error).toContain("already set a password");
      expect(invite).not.toHaveBeenCalled();
    });
  });
});
