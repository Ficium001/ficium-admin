/**
 * Complaints and support cases (app site only). Served by the /api/clients function file as
 * /api/clients?module=cases: the Vercel plan allows 12 function files and this repo has 12.
 *
 *   GET  ?module=cases -> { actor, now, today, can_manage, can_resolve_complaint, open, closed, targets, complaints_12m }
 *   POST ?module=cases (every answer is the fresh view)
 *     { op: "open", kind, category, subject, detail, requester, contact, client_id?, channel, received_at }
 *     { op: "act", id, version, action, text?, upheld?, redress?, at? }
 *     { op: "target", kind, version, ack_hours, resolve_days, reason }
 *     { op: "take", request_id }                            a request from the app becomes a case, and the client is told
 *     { op: "reply", id, version, text, needs_client }      the client reads it in the app
 *     { op: "document", id, document_id, action: "unlock"|"correct", days?, doc_type?, doc_date?, reason }
 *     { op: "document_decide", id, version, decision: "approve"|"reject"|"withdraw", note? }
 *   GET  ?module=cases&documents=<case id> -> { documents }   what that client sent to banks (recorded); never the files
 *
 * What the client wrote is read from the borrower app when it is needed, and what a document is comes from there too, so
 * nobody can type either. If the app does not answer, the cases still show (from_app is null).
 *
 * Deadlines copied from the targets, compliance-only complaint decisions, redress for upheld
 * complaints, the append-only timeline and the audit record are enforced in the admin database
 * (app_admin 0016 and 0027). Request bodies hold personal data and are never logged.
 */
import { requireStaffIdentity } from "./access.js";
import { withAdmin, kickDispatch, type Q } from "./admin-db.js";
import { appHelp, type AppHelp } from "./app-clients.js";
import { makeRegisterHandler, Refused, type DbCall, type RegisterDeps } from "./http.js";
import { MIN_REASON } from "./checks.js";
import { isUuid } from "./offers.js";


export type Deps = RegisterDeps & { app: AppHelp | null; kick: () => Promise<void> };
export const live = (): Deps => ({ requireStaff: (h) => requireStaffIdentity(h), withAdmin, app: appHelp(), kick: kickDispatch });

export const KINDS = ["complaint", "problem", "question", "feedback"] as const;
export const CATEGORIES = ["kyc", "request", "bids", "deal", "document", "account", "app", "fees", "privacy", "conduct", "other"] as const;
export const CHANNELS = ["email", "app", "phone", "letter", "in_person", "social", "other"] as const;
export const ACTIONS = ["note", "acknowledge", "take", "resolve", "withdraw", "reopen", "referred"] as const;
/** What a sent document can be corrected to. ID documents are not among them: a wrong one means a new ID check. */
export const DOC_TYPES = ["title_deed", "valuation_report", "land_registry_extract", "payslip", "employment_letter", "tax_return", "bank_statement",
  "loan_statement", "credit_card_statement", "brn_certificate", "audited_accounts", "insurance_policy", "other"] as const;
const UPHELD = ["upheld", "partly", "not_upheld"] as const;

const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const instant = (v: unknown) => (typeof v === "string" && v.length <= 40 && !Number.isNaN(Date.parse(v)) ? new Date(v).toISOString() : null);
const among = (list: readonly string[], v: string) => list.includes(v);
const view = async (q: Q) => (await q("select api.case_page() as v")).rows[0]?.v ?? null;

/** The call to make, or the one line that says what to fix. */
export function parse(b: Record<string, unknown>, app: AppHelp | null = null): DbCall | ((q: Q) => Promise<unknown>) | string {
  const op = str(b.op);
  if (op === "open") {
    const f = { kind: str(b.kind), category: str(b.category), subject: str(b.subject), detail: str(b.detail),
      requester: str(b.requester), contact: str(b.contact), client: str(b.client_id), channel: str(b.channel) };
    const received = instant(b.received_at);
    if (!among(KINDS, f.kind)) return "Choose what kind of case this is";
    if (!among(CATEGORIES, f.category)) return "Choose what it is about";
    if (!among(CHANNELS, f.channel)) return "Choose how it arrived";
    if (f.subject.length < 5 || f.subject.length > 120) return "Give a subject of 5 to 120 characters";
    if (f.detail.length < 10 || f.detail.length > 4000) return "Describe it in 10 to 4000 characters";
    if (!f.requester || f.requester.length > 120) return "Give the person's name (up to 120 characters)";
    if (!f.contact || f.contact.length > 200) return "Give a way to reach them (up to 200 characters)";
    if (f.client && !isUuid(f.client)) return "The borrower id is not valid: copy it from Borrowers, or leave it empty";
    if (!received) return "Give when it was received";
    return { sql: "select api.case_open($1, $2, $3, $4, $5, $6, $7, $8, $9::timestamptz)",
      params: [f.kind, f.category, f.subject, f.detail, f.requester, f.contact, f.client || null, f.channel, received] };
  }
  if (op === "act") {
    const id = str(b.id), action = str(b.action), text = str(b.text), upheld = str(b.upheld), redress = str(b.redress);
    const version = Number(b.version);
    if (!isUuid(id) || !Number.isInteger(version)) return "Reload the page and try again";
    if (!among(ACTIONS, action)) return "Unknown action";
    if (text.length > 4000) return "That text is too long (4000 characters at most)";
    if (upheld && !among(UPHELD, upheld)) return "Say whether the complaint is upheld, partly upheld or not upheld";
    if (redress.length > 1000) return "The redress is too long (1000 characters at most)";
    const at = b.at == null || b.at === "" ? null : instant(b.at);
    if (b.at && !at) return "Give a valid date and time";
    return { sql: "select api.case_act($1, $2, $3, $4, $5, $6, $7::timestamptz)",
      params: [id, version, action, text || null, upheld || null, redress || null, at] };
  }
  if (op === "target") {
    const kind = str(b.kind), reason = str(b.reason), version = Number(b.version);
    const ack = Number(b.ack_hours), days = Number(b.resolve_days);
    if (!among(KINDS, kind) || !Number.isInteger(version)) return "Reload the page and try again";
    if (!Number.isInteger(ack) || ack < 1 || ack > 720 || !Number.isInteger(days) || days < 1 || days > 365) {
      return "Acknowledge within 1 to 720 hours, answer within 1 to 365 days";
    }
    if (reason.length < MIN_REASON || reason.length > 2000) return `Give a reason of ${MIN_REASON} to 2000 characters`;
    return { sql: "select api.case_target_save($1, $2, $3, $4, $5)", params: [kind, version, ack, days, reason] };
  }
  if (op === "take") {
    const id = str(b.request_id);
    if (!isUuid(id)) return "Reload the page and try again";
    return async (q) => {
      const request = await fromApp(app, (a) => a.one(id));
      if (!request) throw new Refused(404, "That request is no longer in the app");
      await q("select api.case_take_from_app($1)", [JSON.stringify(request)]);
    };
  }
  if (op === "reply") {
    const id = str(b.id), text = str(b.text), version = Number(b.version);
    if (!isUuid(id) || !Number.isInteger(version)) return "Reload the page and try again";
    if (text.length < 5 || text.length > 4000) return "Write between 5 and 4000 characters";
    return { sql: "select api.case_reply($1, $2, $3, $4)", params: [id, version, text, b.needs_client === true] };
  }
  if (op === "document") {
    const id = str(b.id), doc = str(b.document_id), action = str(b.action), reason = str(b.reason), type = str(b.doc_type), date = str(b.doc_date);
    const days = action === "unlock" ? Number(b.days) : null;
    if (!isUuid(id) || !isUuid(doc)) return "Choose the document";
    if (action !== "unlock" && action !== "correct") return "Unknown action";
    if (days !== null && (!Number.isInteger(days) || days < 1 || days > 30)) return "Unlock it for 1 to 30 days";
    if (action === "correct" && !type && !date) return "Give the right type or date";
    if (action === "correct" && type && !among(DOC_TYPES, type)) return "Choose the right type from the list";
    if (action === "correct" && date && !(/^\d{4}-\d{2}-\d{2}$/.test(date) && !Number.isNaN(Date.parse(date)))) return "Give a valid date";
    if (reason.length < MIN_REASON || reason.length > 2000) return `Give a reason of ${MIN_REASON} to 2000 characters`;
    return async (q) => {
      const { client, documents } = await sentBy(q, app, id);
      const d = documents.find((x) => x.id === doc);
      if (!d) throw new Refused(404, "That document is not one this client has with a bank");
      await q("select api.case_document_request($1, $2, $3, $4, $5, $6, $7, $8::date, $9)",
        [id, client, d.id, d.file_name.slice(0, 300), action, days, action === "correct" ? type || null : null, action === "correct" ? date || null : null, reason]);
    };
  }
  if (op === "document_decide") {
    const id = str(b.id), decision = str(b.decision), note = str(b.note), version = Number(b.version);
    if (!isUuid(id) || !Number.isInteger(version)) return "Reload the page and try again";
    if (!among(["approve", "reject", "withdraw"], decision)) return "Unknown action";
    if (decision === "reject" && note.length < MIN_REASON) return `Give a reason of at least ${MIN_REASON} characters`;
    if (note.length > 2000) return "The note is too long";
    return { sql: "select api.case_document_decide($1, $2, $3, $4)", params: [id, version, decision, note || null] };
  }
  return "Unknown action";
}

async function fromApp<T>(app: AppHelp | null, read: (a: AppHelp) => Promise<T>): Promise<T> {
  if (!app) throw new Refused(503, "This needs the borrower app connection (APP_ADMIN_SYNC_URL and APP_ADMIN_SYNC_SIGNING_KEY)");
  try { return await read(app); }
  catch (e) {
    console.error("cases: borrower app", (e as Error).message);
    throw new Refused(502, "The borrower app didn't answer. Nothing was changed. Try again shortly");
  }
}

/** The documents this case's client has with banks. The database checks the permission and records it before we ask. */
async function sentBy(q: Q, app: AppHelp | null, caseId: string) {
  const client = String((await q("select api.case_documents_open($1) as v", [caseId])).rows[0]?.v);
  return { client, documents: await fromApp(app, (a) => a.sentDocuments(client)) };
}

export const makeHandler = (deps: Deps) => makeRegisterHandler({
  name: "support cases",
  notReady: "Cases are not set up on this database yet: its database change has not been applied",
  failed: "Cases could not be loaded",
  view,
  parse: (b) => parse(b, deps.app),
  read: (query) => {
    const id = Array.isArray(query.documents) ? query.documents[0] : query.documents;
    if (id === undefined) return null;
    return async (q) => {
      if (!isUuid(id)) throw new Refused(400, "Reload the page and try again");
      return { documents: (await sentBy(q, deps.app, id)).documents };
    };
  },
  finish: async (v, changed) => {
    if (changed) await deps.kick();
    const from_app = await fromApp(deps.app, (a) => a.all()).catch(() => null);
    return { ...v, from_app };
  },
})(deps);
