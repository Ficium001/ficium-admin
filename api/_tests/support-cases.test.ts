import { describe, it, expect, vi } from "vitest";
import { makeHandler, parse } from "../_lib/support-cases.js";
import type { AppHelp, HelpRequest, SentDocument } from "../_lib/app-clients.js";
import { route } from "../clients.js";
import { AuthError } from "../_lib/access.js";
import { res, fakeAdmin, staffOk, KJ } from "./admin-harness.js";

const H = { authorization: "Bearer staff-token" };
const VIEW = { actor: "kj@ficium.net", now: "2026-11-19T17:00:00Z", today: "2026-11-19", can_manage: true, can_resolve_complaint: true, open: [], closed: [], targets: [], complaints_12m: {} };
const ID = "0193e1a0-0000-7000-8000-000000000001";
const OPEN = { op: "open", kind: "complaint", category: "bids", subject: "No bids after five days", detail: "Posted a home loan request and nothing came in",
  requester: "A. Borrower", contact: "a.borrower@example.com", client_id: "", channel: "email", received_at: "2026-11-18T06:00:00Z" };
const RID = "0193e1a0-0000-7000-8000-0000000000a1", DOC = "0193e1a0-0000-7000-8000-0000000000d1", CLIENT = "0193e1a0-0000-7000-8000-0000000000c1";
const REQUEST = { id: RID, ref: "H-00001", kind: "document", status: "sent", client_id: CLIENT, name: "Priya Sample", messages: [] } as unknown as HelpRequest;
const setup = (fail?: { match: string; err: unknown }, app: AppHelp | null = null) => {
  const db = fakeAdmin({ "api.case_page": { v: VIEW }, "api.case_documents_open": { v: CLIENT } }, fail);
  const kick = vi.fn(async () => undefined);
  return { db, kick, handler: makeHandler({ requireStaff: staffOk(), withAdmin: db.withAdmin, app, kick }) };
};

describe("parsing", () => {
  it("opens a case with the fields the database expects", () => {
    expect(parse(OPEN)).toEqual({ sql: "select api.case_open($1, $2, $3, $4, $5, $6, $7, $8, $9::timestamptz)",
      params: ["complaint", "bids", "No bids after five days", "Posted a home loan request and nothing came in", "A. Borrower",
        "a.borrower@example.com", null, "email", "2026-11-18T06:00:00.000Z"] });
  });
  it.each([
    [{ kind: "rant" }, /kind/], [{ category: "weather" }, /about/], [{ channel: "pigeon" }, /arrived/], [{ subject: "Hi" }, /subject/],
    [{ detail: "short" }, /Describe/], [{ client_id: "nope" }, /borrower id/], [{ received_at: "last week" }, /received/],
  ])("refuses a case with %j", (over, why) => expect(parse({ ...OPEN, ...over })).toMatch(why));

  it("decides a complaint, and edits targets with a reason", () => {
    expect(parse({ op: "act", id: ID, version: 2, action: "resolve", text: "Explained the bidding window", upheld: "partly", redress: "Apology" }))
      .toMatchObject({ params: [ID, 2, "resolve", "Explained the bidding window", "partly", "Apology", null] });
    expect(parse({ op: "act", id: ID, version: 2, action: "resolve", text: "x", upheld: "maybe" })).toMatch(/upheld/);
    expect(parse({ op: "act", id: ID, version: 2, action: "erase" })).toBe("Unknown action");
    expect(parse({ op: "target", kind: "complaint", version: 0, ack_hours: 24, resolve_days: 10, reason: "Tighter targets agreed" }))
      .toMatchObject({ params: ["complaint", 0, 24, 10, "Tighter targets agreed"] });
    expect(parse({ op: "target", kind: "complaint", version: 0, ack_hours: 0, resolve_days: 10, reason: "Tighter targets agreed" })).toMatch(/Acknowledge/);
  });
});

describe("requests from the app, and documents", () => {
  const app = (over: Partial<AppHelp> = {}): AppHelp => ({ all: vi.fn(async () => [REQUEST]), one: vi.fn(async () => REQUEST),
    sentDocuments: vi.fn(async () => [{ id: DOC, doc_type: "payslip", file_name: "october.pdf" } as SentDocument]), ...over });
  const post = async (body: object, a: AppHelp | null = app()) => {
    const s = setup(undefined, a); const r = res();
    await s.handler({ method: "POST", headers: H, body }, r);
    return { ...s, r, sql: s.db.calls.map((c) => [c.sql.match(/api\.\w+/)?.[0], c.params] as const) };
  };
  const UNLOCK = { op: "document", id: ID, document_id: DOC, action: "unlock", days: 7, reason: "The client sent the wrong month" };

  it("takes the app's own record, never what the browser sent, then sends the news and shows it", async () => {
    const t = await post({ op: "take", request_id: RID, name: "Somebody else" });
    expect(t.sql[0]).toEqual(["api.case_take_from_app", [JSON.stringify(REQUEST)]]);
    expect(t.kick).toHaveBeenCalledOnce();
    expect(t.r.body).toMatchObject({ from_app: [REQUEST] });
    expect((await post({ op: "take", request_id: RID }, app({ one: async () => null }))).r.code).toBe(404);
  });

  it("asks to unlock only a document this client has with a bank, by the app's name for it", async () => {
    const t = await post({ ...UNLOCK, document_name: "typed.pdf" });
    expect(t.sql.slice(0, 2)).toEqual([["api.case_documents_open", [ID]],
      ["api.case_document_request", [ID, CLIENT, DOC, "october.pdf", "unlock", 7, null, null, "The client sent the wrong month"]]]);
    expect((await post({ ...UNLOCK, document_id: RID })).r.code).toBe(404);
    const c = await post({ ...UNLOCK, action: "correct", doc_type: "", doc_date: "2026-11-30" });
    expect(c.sql[1]![1]).toEqual([ID, CLIENT, DOC, "october.pdf", "correct", null, null, "2026-11-30", "The client sent the wrong month"]);
  });

  it.each([
    [{ ...UNLOCK, days: 31 }, /1 to 30/], [{ ...UNLOCK, reason: "short" }, /reason/], [{ ...UNLOCK, action: "delete" }, /Unknown/], [{ ...UNLOCK, document_id: "" }, /Choose/],
    [{ ...UNLOCK, action: "correct" }, /type or date/], [{ ...UNLOCK, action: "correct", doc_type: "passport" }, /from the list/], [{ ...UNLOCK, action: "correct", doc_date: "2026-13-40" }, /valid date/],
    [{ op: "take", request_id: "x" }, /Reload/], [{ op: "reply", id: ID, version: 1, text: "Hi" }, /5 and 4000/],
    [{ op: "document_decide", id: ID, version: 1, decision: "reject", note: "no" }, /reason/], [{ op: "document_decide", id: ID, version: 1, decision: "force" }, /Unknown/],
  ])("says what to fix in %j", (body, why) => expect(parse(body)).toMatch(why));

  it("replies and decides", () => {
    expect(parse({ op: "reply", id: ID, version: 3, text: " Which month? ", needs_client: true })).toMatchObject({ params: [ID, 3, "Which month?", true] });
    expect(parse({ op: "document_decide", id: ID, version: 1, decision: "approve" })).toMatchObject({ params: [ID, 1, "approve", null] });
  });

  it("lists a client's documents after the database has allowed and recorded it", async () => {
    const a = app(); const s = setup(undefined, a); const r = res();
    await s.handler({ method: "GET", headers: H, query: { documents: ID } }, r);
    expect([r.code, r.body]).toEqual([200, { documents: [expect.objectContaining({ id: DOC })] }]);
    const no = setup({ match: "api.case_documents_open", err: { code: "42501", message: "permission denied: document.request" } }, a); const r2 = res();
    await no.handler({ method: "GET", headers: H, query: { documents: ID } }, r2);
    expect(r2.code).toBe(403);
    expect(a.sentDocuments).toHaveBeenCalledOnce();
  });

  it("still shows the cases when the app does not answer, and changes nothing that needs it", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const down = async (): Promise<never> => { throw new Error("borrower app answered 503"); };
      const s = setup(undefined, app({ all: down })); const r = res();
      await s.handler({ method: "GET", headers: H }, r);
      expect([r.code, (r.body as any).from_app]).toEqual([200, null]);
      const t = await post({ op: "take", request_id: RID }, app({ one: down }));
      expect([t.r.code, t.sql, t.kick.mock.calls.length]).toEqual([502, [], 0]);
      expect((await post({ op: "take", request_id: RID }, null)).r.code).toBe(503);
    } finally { spy.mockRestore(); }
  });
});

describe("cases endpoint", () => {
  it("GET reads the view; POST runs the call then returns the fresh view", async () => {
    const { db, handler } = setup(); const r = res(); const r2 = res();
    await handler({ method: "GET", headers: H }, r);
    await handler({ method: "POST", headers: H, body: OPEN }, r2);
    expect([r.code, r.body, r2.code]).toEqual([200, { ...VIEW, from_app: null }, 200]);
    expect(db.sessions[0]!.staff).toEqual(KJ);
    expect(db.calls.map((c) => c.sql.match(/api\.\w+/)?.[0])).toEqual(["api.case_page", "api.case_open", "api.case_page"]);
  });

  it("maps refusals and never logs what the person wrote", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      for (const [err, code] of [[{ code: "42501", message: "permission denied: case.resolve_complaint" }, 403], [{ code: "40001", message: "x" }, 409],
        [{ code: "42883", message: "x" }, 503], [{ code: "XX000", message: "boom" }, 500]] as const) {
        const s = setup({ match: "api.case_open", err }); const rr = res();
        await s.handler({ method: "POST", headers: H, body: OPEN }, rr);
        expect(rr.code).toBe(code);
      }
      expect(JSON.stringify(spy.mock.calls)).not.toContain("a.borrower@example.com");
    } finally { spy.mockRestore(); }
  });

  it("refuses anyone not signed in and other methods", async () => {
    const db = fakeAdmin();
    const h = makeHandler({ requireStaff: vi.fn(async () => { throw new AuthError(401, "Not signed in", "NO_TOKEN"); }), withAdmin: db.withAdmin, app: null, kick: async () => undefined });
    const r = res(); await h({ method: "GET", headers: {} }, r);
    const r2 = res(); await setup().handler({ method: "PATCH", headers: H }, r2);
    expect([r.code, r2.code]).toEqual([401, 405]);
  });

  it("routes ?module=cases", () => {
    const clients = vi.fn(), dp = vi.fn(), cases = vi.fn();
    route(clients, dp, cases)({ headers: {}, query: { module: "cases" } } as any, res());
    expect([clients.mock.calls.length, dp.mock.calls.length, cases.mock.calls.length]).toEqual([0, 0, 1]);
  });
});
