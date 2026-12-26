import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { CasesView, deadline, summary } from "./CasesPage";
import { documentSays } from "./documents";
import { fresh, type Case, type HelpRequest, type View } from "./api";

const NOW = "2026-11-19T12:00:00Z";
const c = (over: Partial<Case> = {}): Case => ({
  id: "0193e1a0-0000-7000-8000-000000000001", ref: "CASE-0001", kind: "complaint", category: "bids", subject: "No bids after five days",
  detail: "Posted a home loan request and nothing came in", requester: "A. Borrower", contact: "a@example.com", client_id: null, channel: "email",
  received_at: "2026-11-18T06:00:00Z", ack_due_at: "2026-11-20T06:00:00Z", resolve_due_on: "2026-12-03", days_left: 14, ack_overdue: false,
  acknowledged_at: null, status: "open", outcome: null, upheld: null, redress: null, referred_to: null, referred_at: null, resolved_at: null,
  resolved_by: null, on_time: null, owner: "op@ficium.net", mine: false, reopened: 0, version: 1,
  events: [{ at: "2026-11-18T06:05:00Z", by: "op@ficium.net", kind: "opened", text: "Opened." }],
  app_request_id: null, app_ref: null, document_id: null, document_name: null, documents: [], ...over,
});
const REG = { received: 0, resolved: 0, on_time: 0, upheld: 0, partly: 0, not_upheld: 0, referred: 0, by_category: {} };
const view = (over: Partial<View> = {}): View => ({ actor: "kj@ficium.net", now: NOW, today: "2026-11-19", can_manage: true, can_resolve_complaint: true,
  open: [c()], closed: [], targets: [{ kind: "complaint", ack_hours: 48, resolve_days: 15, version: 0, updated_by: null, updated_at: NOW }], complaints_12m: REG,
  can_request_document: true, can_approve_document: true, waiting_documents: [], taken: [], from_app: [], ...over });
const render = (v: View, open: string | null = null, tab = "open") => renderToStaticMarkup(<CasesView view={v} onChange={() => undefined} initiallyOpen={open} tab={tab} />);
const text = (v: View, open: string | null = null, tab = "open") => render(v, open, tab).replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ");

describe("Complaints and cases page", () => {
  it("leads with missed deadlines and says how many open cases are complaints", () => {
    expect(summary(view({ open: [c({ ack_overdue: true })] }))).toEqual({ tone: "danger", text: "1 case has missed a deadline. 1 of the open cases is a complaint." });
    expect(summary(view({ open: [c({ days_left: 2, kind: "question" })] }))).toEqual({ tone: "warn", text: "1 case is due within 3 days." });
    expect(summary(view({ open: [] })).text).toBe("No open cases.");
    expect([deadline(c({ ack_overdue: true })).text, deadline(c({ days_left: -2 })).text, deadline(c({ days_left: null, on_time: false })).text])
      .toEqual(["Not acknowledged in time", "Answer overdue by 2 days", "Answered late"]);
  });

  it("shows each case with its kind and deadline, times in Mauritius", () => {
    expect(text(view())).toMatch(/No bids after five days CASE-0001, Bids A\. Borrower Email, 18 Nov, 10:00 Complaint Answer due in 14 days/);
  });

  it("only compliance can answer a complaint; anyone managing can answer a question", () => {
    const op = view({ can_resolve_complaint: false });
    expect(text(op, c().id)).not.toContain("Record the answer…");
    expect(text(op, c().id)).toContain("Only compliance can decide a complaint.");
    const q = view({ can_resolve_complaint: false, open: [c({ kind: "question" })] });
    expect(text(q, c().id)).toContain("Record the answer…");
  });

  it("shows the complaints register: on time, upheld, taken further, by subject", () => {
    const t = text(view({ complaints_12m: { received: 4, resolved: 3, on_time: 2, upheld: 1, partly: 1, not_upheld: 1, referred: 1, by_category: { bids: 3, fees: 1 } } }), null, "register");
    expect(t).toMatch(/Received 4 1 still open Answered on time 67% 2 of 3 answered Upheld 67% 1 fully, 1 partly, 1 not Taken further 1/);
    expect(t).toMatch(/Bids 3 Fees 1/);
  });

  it("shows targets as Ficium's own", () => {
    const t = text(view(), null, "targets");
    expect(t).toMatch(/Complaint 48 hours 15 days/);
    expect(t).toContain("Ficium's own targets");
  });

  const asked = (over: Partial<HelpRequest> = {}): HelpRequest => ({ id: "r1", ref: "H-00001", kind: "document", status: "sent", created_at: "2026-11-18T06:00:00Z", updated_at: "2026-11-18T06:00:00Z",
    client_id: "c1", name: "Priya Sample", contact: "priya@example.com", sent_for: [], document: { id: "d1", doc_type: "payslip", file_name: "october.pdf", doc_date: null, unlocked_until: null },
    messages: [{ from_client: true, body: "I sent October", at: "2026-11-18T06:00:00Z" }], ...over });

  it("lists what clients asked in the app until somebody takes it, and says when the app is away", () => {
    const v = view({ from_app: [asked(), asked({ id: "r2", name: "Taken Already" }), asked({ id: "r3", name: "Gone", status: "withdrawn" })], taken: ["r2"] });
    expect(fresh(v).map((r) => r.id)).toEqual(["r1"]);
    expect(text(v, null, "new")).toMatch(/Wrong document sent H-00001, october\.pdf Priya Sample/);
    expect(text(v, null, "new")).not.toMatch(/Taken Already|Gone/);
    expect(text(view({ from_app: null }), null, "new")).toContain("The borrower app did not answer");
    expect(text(view(), null, "new")).toContain("No new requests");
  });

  it("keeps what the client reads apart from staff's own notes", () => {
    const mine = c({ kind: "problem", app_request_id: "r1", app_ref: "H-00001", client_id: "c1", document_id: "d1" });
    const t = text(view({ open: [mine], from_app: [asked({ status: "in_review", messages: [...asked().messages, { from_client: false, body: "Which month?", at: NOW }, { from_client: true, body: "November", at: NOW }] })] }), mine.id);
    expect(t).toContain("The client has replied.");
    expect(t).toMatch(/Ficium Which month\? .*Priya Sample November/);
    expect(t).toContain("Write to the client…");
    expect(t).toContain("Add a note (staff only)");
    expect(t).toContain("Unlock or correct a document…");
    expect(text(view({ open: [c()] }), c().id)).not.toMatch(/Write to the client|Unlock or correct/); // no app request, no borrower on it
    expect(text(view({ open: [mine], can_request_document: false }), mine.id)).not.toContain("Unlock or correct");
    expect(text(view({ open: [mine], from_app: [asked({ status: "withdrawn" })] }), mine.id)).toContain("The client withdrew this in the app");
  });

  it("says what a decision about a document does", () => {
    const r = { document_name: "october.pdf", days: null, doc_type: null, doc_date: null };
    expect(documentSays({ ...r, action: "unlock", days: 1 })).toBe("Unlock october.pdf for 1 day");
    expect(documentSays({ ...r, action: "correct", doc_type: "bank_statement", doc_date: "2026-11-30" })).toBe("Correct october.pdf: type to bank statement and date to 30 Nov 2026");
  });

  it("renders what people wrote as text, never markup", () => {
    expect(render(view({ open: [c({ detail: "<img src=x onerror=alert(1)>" })] }), c().id)).toContain("&lt;img src=x onerror=alert(1)&gt;");
  });
});
