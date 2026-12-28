import { describe, it, expect, vi } from "vitest";
import { makeHandler, buildDocType } from "../compliance.js";
import { rows } from "../_lib/change.js";
import { res, fakeAdmin, staffOk } from "./admin-harness.js";

const INST = "33333333-3333-4333-8333-333333333333";
const DT = "66666666-6666-4666-8666-666666666666";
const REQ = "55555555-5555-4555-8555-555555555555";
const H = { authorization: "Bearer staff-token", "x-request-id": "req-9" };
const post = (b: Record<string, unknown>) => ({ method: "POST", headers: H, body: b });
const PATH = `${INST}/staff/${DT}/77777777-7777-4777-8777-777777777777.pdf`;
const TYPE = { action: "doc_type_request", code: "board_resolution", label: "Board resolution", is_mandatory: true,
  applies_to: ["commercial_bank"], reason: "Required by the BoM onboarding circular" };
const TYPES = [{ code: "aml_policy", label: "AML/CFT Policy", description: null, is_mandatory: true, applies_to: null,
  sort_order: 5, retired_at: null }];

describe("/api/compliance: required documents and staff uploads", () => {
  it("an upload link needs compliance.review, then comes from portal-api", async () => {
    const db = fakeAdmin(); const p = vi.fn(async () => ({ upload_url: "https://s/u", storage_path: PATH })); const r = res();
    await makeHandler({ requireStaff: staffOk(), withAdmin: db.withAdmin, portal: p })(
      post({ action: "upload_url", institution_id: INST, doc_type_id: DT, file_name: "Resolution.pdf", mime_type: "application/pdf" }), r);
    expect(r.code).toBe(200);
    expect(db.calls[0]!.sql).toContain("require_permission('compliance.review')");
    expect(p).toHaveBeenCalledWith("query", { op: "document.upload_url",
      args: { institution_id: INST, doc_type_id: DT, file_name: "Resolution.pdf", mime_type: "application/pdf" } }, "staff-token");
  });

  it("registering is prepared, sent and recorded in ONE admin transaction", async () => {
    const cmd = { op: "document.register", command_id: "c1", maker_sub: "m", args: {} };
    const db = fakeAdmin({ "api.document_upload_prepare": { v: cmd } }); const p = vi.fn(async () => ({ id: "d1", status: "pending" })); const r = res();
    await makeHandler({ requireStaff: staffOk(), withAdmin: db.withAdmin, portal: p })(
      post({ action: "upload_register", institution_id: INST, doc_type_id: DT, storage_path: PATH, file_name: "r.pdf",
        mime_type: "application/pdf", expiry_date: "2027-12-31" }), r);
    expect(r.code).toBe(200);
    expect(db.sessions).toHaveLength(1);
    expect(db.calls.map((c) => c.sql.match(/api\.\w+/)?.[0])).toEqual(["api.document_upload_prepare", "api.document_upload_record_result"]);
    expect(db.calls[0]!.params).toEqual([INST, DT, PATH, "r.pdf", "application/pdf", "2027-12-31"]);
    expect(p).toHaveBeenCalledWith("commands", cmd, "staff-token");
  });

  it.each([
    [{ action: "upload_url", institution_id: INST, doc_type_id: DT, file_name: "x.exe", mime_type: "application/x-msdownload" }, "PDF, PNG or JPEG"],
    [{ action: "upload_url", institution_id: INST, doc_type_id: DT, file_name: "../x.pdf", mime_type: "application/pdf" }, "file_name"],
    [{ action: "upload_register", institution_id: INST, doc_type_id: DT, storage_path: `${INST}/other/x.pdf`, file_name: "r.pdf", mime_type: "application/pdf" }, "storage_path"],
    [{ action: "upload_register", institution_id: INST, doc_type_id: DT, storage_path: PATH, file_name: "r.pdf", mime_type: "application/pdf", expiry_date: "31/12/2027" }, "expiry_date"],
    [{ ...TYPE, code: "Board Resolution" }, "Code"],
    [{ ...TYPE, applies_to: ["casino"] }, "Applies to"],
    [{ ...TYPE, is_mandatory: "yes" }, "required to bid"],
    [{ ...TYPE, reason: "short" }, "10 characters"],
  ])("refuses bad input before anything is asked or recorded %#", async (body, msg) => {
    const db = fakeAdmin(); const p = vi.fn(); const r = res();
    await makeHandler({ requireStaff: staffOk(), withAdmin: db.withAdmin, portal: p })(post(body), r);
    expect(r.code).toBe(400); expect(r.body.error).toContain(msg);
    expect(p).not.toHaveBeenCalled(); expect(db.calls).toHaveLength(0);
  });

  it("a document type change is a four-eyes request showing what changes", async () => {
    const db = fakeAdmin({ "api.change_request_create": { v: { id: REQ, status: "pending" } } });
    const p = vi.fn(async () => TYPES); const r = res();
    await makeHandler({ requireStaff: staffOk(), withAdmin: db.withAdmin, portal: p })(post(TYPE), r);
    expect(r.code).toBe(200);
    const params = db.calls[0]!.params as any[];
    expect(params.slice(0, 3)).toEqual(["doc_type.set", "board_resolution", "Board resolution"]);
    expect(params[3]).toEqual({ code: "board_resolution", label: "Board resolution", is_mandatory: true,
      applies_to: ["commercial_bank"], countries: null, sort_order: 0, retired: false });
    expect(params[5]).toEqual({ exists: false });
    expect(params[6].rows).toContainEqual({ field: "Document", before: "New document type", after: "Board resolution" });
    expect(params[6].rows).toContainEqual({ field: "Applies to", before: null, after: "Commercial banks" });
  });

  it("approving checks the record did not move, then applies it through portal-api", async () => {
    const command = { op: "doc_type.set", args: { code: "aml_policy", label: "AML/CFT Policy", is_mandatory: true, applies_to: null, retired: true } };
    const db = fakeAdmin({ "api.change_request_approve": { v: { command } }, "api.change_request_record_result": { v: { id: REQ, status: "approved" } } });
    const p = vi.fn(async (kind: string) => (kind === "query" ? TYPES : { code: "aml_policy" })); const r = res();
    await makeHandler({ requireStaff: staffOk(), withAdmin: db.withAdmin, portal: p })(post({ action: "doc_type_approve", id: REQ, version: 1 }), r);
    expect(r.code).toBe(200);
    expect(db.calls.map((c) => c.sql.match(/api\.\w+/)?.[0])).toEqual([
      "api.change_request_approve", "api.change_request_confirm_unchanged", "api.change_request_record_result"]);
    expect(p).toHaveBeenCalledWith("commands", command, "staff-token");
  });

  it("approving something that is not a document type change sends nothing", async () => {
    const db = fakeAdmin({ "api.change_request_approve": { v: { command: { op: "institution.suspend" } } } });
    const p = vi.fn(); const r = res();
    await makeHandler({ requireStaff: staffOk(), withAdmin: db.withAdmin, portal: p })(post({ action: "doc_type_approve", id: REQ, version: 1 }), r);
    expect(r.code).toBe(400); expect(p).not.toHaveBeenCalled();
  });

  it("retiring reads as a status change from In use to Retired", () => {
    const b = buildDocType({ ...TYPE, code: "aml_policy", label: "AML/CFT Policy", applies_to: null, retired: true });
    const out = rows("doc_type.set", b.args, { exists: true, label: "AML/CFT Policy", is_mandatory: true, applies_to: null, retired: false });
    expect(out).toContainEqual({ field: "Status", before: "In use", after: "Retired" });
    expect(out).toContainEqual({ field: "Applies to", before: "Every bank", after: "Every bank" });
  });
});
