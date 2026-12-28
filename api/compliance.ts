/**
 * Portal admin site only. Banks' compliance: documents and waivers.
 *
 * GET  /api/compliance                         -> { overview, requests }
 * GET  /api/compliance?view=documents&institution_id=&status=  -> { documents }
 * GET  /api/compliance?view=doc_types                          -> { doc_types, requests }
 * POST /api/compliance { action, ... }
 *   download        { doc_id }                                        -> { url, file_name }
 *   review          { doc_id, institution_id, decision, reason?, expiry_date? }   (one person;
 *                   never the person who uploaded it for the bank)
 *   upload_url      { institution_id, doc_type_id, file_name, mime_type }  -> { upload_url, storage_path }
 *                   a one-time link: the browser PUTs the file straight to storage
 *   upload_register { institution_id, doc_type_id, storage_path, file_name, mime_type, expiry_date? }
 *                   records it as the bank's document (pending; one person)
 *   doc_type_request { code, label, description?, is_mandatory, applies_to, sort_order?, retired?, reason }
 *   doc_type_approve { id, version, note? }   four-eyes: never the person who asked
 *   doc_type_reject  { id, version, note }
 *   doc_type_cancel  { id, version }
 *   waiver_request  { institution_id, institution_name, waiver_action, waived_until?, reason }
 *   waiver_approve  { id, version, note? }    four-eyes: never the person who asked
 *   waiver_reject   { id, version, note }
 *   waiver_cancel   { id, version }
 *
 * Bank data is read and changed ONLY through portal-api (signed + the caller's
 * own MFA token). The admin DB decides who may do what and records it. For a
 * change, the admin-DB transaction stays open across the portal call: if the
 * portal refuses or cannot be reached, the transaction rolls back and nothing
 * is recorded as done anywhere. Retries are safe (idempotent command_id).
 */
import { requireStaffIdentity, AuthError, type Staff } from "./_lib/access.js";
import { withAdmin, requestMeta, dbError, type Q, type Meta } from "./_lib/admin-db.js";
import { portalApi, bearer } from "./_lib/portal-api.js";
import { PortalApiError, type PortalCall } from "./_lib/portal-call.js";
import { onlyOn } from "./_lib/site.js";
import { describeChange, snapshot, ChangeError } from "./_lib/change.js";
import type { Req, Res } from "./_lib/http.js";


export type Deps = {
  requireStaff: (h: Req["headers"]) => Promise<Staff>;
  withAdmin: <T>(s: Staff, m: Meta, fn: (q: Q) => Promise<T>) => Promise<T>;
  portal: PortalCall;
};
const live: Deps = { requireStaff: (h) => requireStaffIdentity(h), withAdmin, portal: portalApi() };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");

const DOC_CODE = /^[a-z][a-z0-9_]{2,40}$/;
const INSTITUTION_TYPES = new Set(["commercial_bank", "fintech", "micro_credit", "leasing", "insurance", "cooperative", "other"]);
const UPLOAD_TYPES = new Set(["application/pdf", "image/png", "image/jpeg"]);

class Bad extends Error {}
const need = (ok: boolean, msg: string) => { if (!ok) throw new Bad(msg); };
const uuid = (v: unknown, name: string) => { const s = str(v); need(UUID.test(s), `${name} is missing or not valid`); return s; };
const version = (v: unknown) => { const n = Number(v); need(Number.isInteger(n) && n >= 1, "version is required"); return n; };

const fileName = (v: unknown) => {
  const n = str(v);
  need(n.length >= 1 && n.length <= 200 && !/[\\/]/.test(n) && !n.startsWith("."), "file_name is not valid");
  return n;
};

/** Exact args portal-api will receive for doc_type.set; validated here AND by portal-api. */
export function buildDocType(b: Record<string, unknown>) {
  const code = str(b.code), label = str(b.label), description = str(b.description), reason = str(b.reason);
  need(DOC_CODE.test(code), "Code: 3-41 lower-case letters, digits or _, starting with a letter");
  need(label.length >= 2 && label.length <= 120, "Name: 2-120 characters");
  need(description.length <= 500, "Description: at most 500 characters");
  need(typeof b.is_mandatory === "boolean", "Say whether the document is required to bid");
  const applies = b.applies_to == null ? null : b.applies_to;
  need(applies === null || (Array.isArray(applies) && applies.length > 0
    && applies.every((t) => INSTITUTION_TYPES.has(String(t))) && new Set(applies).size === applies.length),
    "Applies to: every bank, or a list of institution types");
  const countries = b.countries == null ? null : b.countries;
  need(countries === null || (Array.isArray(countries) && countries.length > 0 && countries.every((c) => /^[A-Z]{2}$/.test(String(c)))
    && new Set(countries).size === countries.length), "Countries: every country, or a list of 2-letter codes");
  const order = b.sort_order == null ? 0 : Number(b.sort_order);
  need(Number.isInteger(order) && order >= 0 && order <= 1000, "Order: 0-1000");
  need(b.retired == null || typeof b.retired === "boolean", "retired must be true or false");
  need(reason.length >= 10, "Give a reason of at least 10 characters");
  return {
    key: code, label, reason,
    args: { code, label, ...(description && { description }), is_mandatory: b.is_mandatory as boolean,
            applies_to: applies as string[] | null, countries: countries as string[] | null, sort_order: order, retired: b.retired === true },
  };
}

export function makeHandler(deps: Deps) {
  return async function handler(req: Req, res: Res) {
    res.setHeader("Cache-Control", "no-store");
    let staff: Staff;
    try {
      staff = await deps.requireStaff(req.headers);
    } catch (e) {
      const status = e instanceof AuthError ? e.status : 401;
      return res.status(status).json({ error: e instanceof Error ? e.message : "Not signed in", code: e instanceof AuthError ? e.code : undefined });
    }
    const meta = requestMeta(req.headers);
    const actor = bearer(req.headers);
    const list = async (q: Q) => (await q("select api.waiver_request_list(null) as v")).rows[0]?.v ?? [];
    const typeRequests = async (q: Q) => (await q("select api.change_request_list(null, 'doc_type') as v")).rows[0]?.v ?? [];

    try {
      if (req.method === "GET") {
        if (one(req.query?.view) === "documents") {
          const iid = str(one(req.query?.institution_id));
          const status = str(one(req.query?.status));
          need(!iid || UUID.test(iid), "institution_id is not valid");
          need(!status || ["pending", "approved", "rejected", "expired"].includes(status), "status is not valid");
          // The admin DB confirms the caller may read compliance before the portal is asked.
          await deps.withAdmin(staff, meta, list);
          const documents = await deps.portal("query", { op: "documents.list", args: { ...(iid && { institution_id: iid }), ...(status && { status }) } }, actor);
          return res.status(200).json({ documents });
        }
        if (one(req.query?.view) === "doc_types") {
          const requests = await deps.withAdmin(staff, meta, async (q) => {
            await q("select api.require_permission('compliance.read')");
            return typeRequests(q);
          });
          const docTypes = await deps.portal("query", { op: "doc_types.list", args: {} }, actor);
          return res.status(200).json({ doc_types: docTypes, requests });
        }
        const requests = await deps.withAdmin(staff, meta, list);
        const overview = await deps.portal("query", { op: "compliance.overview", args: {} }, actor);
        return res.status(200).json({ overview, requests });
      }

      if (req.method !== "POST") {
        res.setHeader("Allow", "GET, POST");
        return res.status(405).json({ error: "Method not allowed" });
      }
      const b = (typeof req.body === "string" ? JSON.parse(req.body) : req.body ?? {}) as Record<string, unknown>;

      switch (b.action) {
        case "download": {
          const doc = uuid(b.doc_id, "doc_id");
          await deps.withAdmin(staff, meta, list);
          return res.status(200).json(await deps.portal("query", { op: "document.download", args: { doc_id: doc } }, actor));
        }
        case "review": {
          const doc = uuid(b.doc_id, "doc_id"), iid = uuid(b.institution_id, "institution_id");
          const decision = str(b.decision), reason = str(b.reason), expiry = str(b.expiry_date);
          need(decision === "approve" || decision === "reject", "decision must be approve or reject");
          need(decision === "approve" || reason.length >= 5, "Say why the document is rejected");
          need(!expiry || DATE.test(expiry), "expiry_date must be YYYY-MM-DD");
          const out = await deps.withAdmin(staff, meta, async (q) => {
            const cmd = (await q("select api.document_review_prepare($1, $2, $3, $4, $5) as v",
              [doc, iid, decision, reason || null, expiry || null])).rows[0]?.v;
            const result = await deps.portal("commands", cmd, actor);
            await q("select api.document_review_record_result($1, $2)", [cmd.command_id, { data: result }]);
            return result;
          });
          return res.status(200).json({ result: out });
        }
        case "upload_url": {
          const iid = uuid(b.institution_id, "institution_id"), dt = uuid(b.doc_type_id, "doc_type_id");
          const name = fileName(b.file_name), mime = str(b.mime_type);
          need(UPLOAD_TYPES.has(mime), "Upload a PDF, PNG or JPEG file");
          await deps.withAdmin(staff, meta, async (q) => { await q("select api.require_permission('compliance.review')"); });
          return res.status(200).json(await deps.portal("query",
            { op: "document.upload_url", args: { institution_id: iid, doc_type_id: dt, file_name: name, mime_type: mime } }, actor));
        }
        case "upload_register": {
          const iid = uuid(b.institution_id, "institution_id"), dt = uuid(b.doc_type_id, "doc_type_id");
          const name = fileName(b.file_name), mime = str(b.mime_type), path = str(b.storage_path), expiry = str(b.expiry_date);
          need(UPLOAD_TYPES.has(mime), "Upload a PDF, PNG or JPEG file");
          need(path.startsWith(`${iid}/staff/${dt}/`) && path.length <= 300, "storage_path does not belong to this upload");
          need(!expiry || DATE.test(expiry), "expiry_date must be YYYY-MM-DD");
          const out = await deps.withAdmin(staff, meta, async (q) => {
            const cmd = (await q("select api.document_upload_prepare($1, $2, $3, $4, $5, $6) as v",
              [iid, dt, path, name, mime, expiry || null])).rows[0]?.v;
            const result = await deps.portal("commands", cmd, actor);
            await q("select api.document_upload_record_result($1, $2)", [cmd.command_id, { data: result }]);
            return result;
          });
          return res.status(200).json({ result: out });
        }
        case "doc_type_request": {
          const r = buildDocType(b);
          const { before, change } = await describeChange("doc_type.set", r.args, deps.portal, actor);
          const out = await deps.withAdmin(staff, meta, async (q) =>
            (await q("select api.change_request_create($1, $2, $3, $4, $5, $6, $7) as v",
              ["doc_type.set", r.key, r.label, r.args, r.reason, before, change])).rows[0]?.v);
          return res.status(200).json({ request: out });
        }
        case "doc_type_approve": {
          const id = uuid(b.id, "id"), v = version(b.version), note = str(b.note);
          const out = await deps.withAdmin(staff, meta, async (q) => {
            const a = (await q("select api.change_request_approve($1, $2, $3) as v", [id, v, note || null])).rows[0]?.v;
            need(a?.command?.op === "doc_type.set", "That request is not a document type change");
            await q("select api.change_request_confirm_unchanged($1, $2)", [id, await snapshot("doc_type.set", a.command.args, deps.portal, actor)]);
            const result = await deps.portal("commands", a.command, actor);
            return (await q("select api.change_request_record_result($1, $2) as v", [id, { data: result }])).rows[0]?.v;
          });
          return res.status(200).json({ request: out });
        }
        case "doc_type_reject": {
          const id = uuid(b.id, "id"), v = version(b.version), note = str(b.note);
          need(note.length >= 10, "Give a reason of at least 10 characters");
          const out = await deps.withAdmin(staff, meta, async (q) =>
            (await q("select api.change_request_reject($1, $2, $3) as v", [id, v, note])).rows[0]?.v);
          return res.status(200).json({ request: out });
        }
        case "doc_type_cancel": {
          const id = uuid(b.id, "id"), v = version(b.version);
          const out = await deps.withAdmin(staff, meta, async (q) =>
            (await q("select api.change_request_cancel($1, $2) as v", [id, v])).rows[0]?.v);
          return res.status(200).json({ request: out });
        }
        case "waiver_request": {
          const iid = uuid(b.institution_id, "institution_id");
          const name = str(b.institution_name), what = str(b.waiver_action), until = str(b.waived_until), reason = str(b.reason);
          need(name.length > 0 && name.length <= 200, "institution_name is required");
          need(what === "grant" || what === "revoke", "waiver_action must be grant or revoke");
          need(what === "revoke" || !Number.isNaN(Date.parse(until)), "waived_until is required for a grant");
          need(reason.length >= 10, "Give a reason of at least 10 characters");
          const r = await deps.withAdmin(staff, meta, async (q) =>
            (await q("select api.waiver_request_create($1, $2, $3, $4, $5) as v",
              [iid, name, what, what === "grant" ? until : null, reason])).rows[0]?.v);
          return res.status(200).json({ request: r });
        }
        case "waiver_approve": {
          const id = uuid(b.id, "id"), v = version(b.version), note = str(b.note);
          const out = await deps.withAdmin(staff, meta, async (q) => {
            const a = (await q("select api.waiver_request_approve($1, $2, $3) as v", [id, v, note || null])).rows[0]?.v;
            const result = await deps.portal("commands", a.command, actor);
            return (await q("select api.waiver_request_record_result($1, $2) as v", [id, { data: result }])).rows[0]?.v;
          });
          return res.status(200).json({ request: out });
        }
        case "waiver_reject": {
          const id = uuid(b.id, "id"), v = version(b.version), note = str(b.note);
          need(note.length >= 10, "Give a reason of at least 10 characters");
          const r = await deps.withAdmin(staff, meta, async (q) =>
            (await q("select api.waiver_request_reject($1, $2, $3) as v", [id, v, note])).rows[0]?.v);
          return res.status(200).json({ request: r });
        }
        case "waiver_cancel": {
          const id = uuid(b.id, "id"), v = version(b.version);
          const r = await deps.withAdmin(staff, meta, async (q) =>
            (await q("select api.waiver_request_cancel($1, $2) as v", [id, v])).rows[0]?.v);
          return res.status(200).json({ request: r });
        }
        default:
          return res.status(400).json({ error: "Unknown action" });
      }
    } catch (e: any) {
      if (e instanceof Bad || e instanceof ChangeError) return res.status(400).json({ error: e.message });
      if (e instanceof SyntaxError) return res.status(400).json({ error: "Body must be JSON" });
      if (e instanceof PortalApiError) return res.status(e.status).json({ error: e.message, code: e.code });
      const m = dbError(e);
      if (m) return res.status(m.status).json({ error: m.error });
      console.error("compliance admin error", e?.code, e?.message);
      return res.status(500).json({ error: "Something went wrong. Nothing was changed" });
    }
  };
}

export default onlyOn("portal", makeHandler(live));
