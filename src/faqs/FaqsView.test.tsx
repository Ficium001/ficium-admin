import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { differs, type Faq, type State } from "./api";
import { FaqsView, statusOf } from "./FaqsPage";

const text = { topic: "Borrowing", question: "Can I repay early?", answer: "Your contract decides." };
const faq = (o: Partial<Faq> = {}): Faq => ({ ...text, id: "a", country: "MU", version: 1, shown: text, note: null, waiting_by: null, waiting_since: null, mine: false, edited_by_me: false,
  updated_at: "2026-12-30T08:00:00Z", updated_by: "kj@ficium.net", ...o });
const view = (faqs: Faq[], o: { change?: boolean; use?: Record<string, { opened: number; asked: number }> | null; noUse?: boolean } = {}) => renderToStaticMarkup(
  <FaqsView state={{ actor: "kj@ficium.net", can: { change: o.change ?? true, approve: true }, faqs, history: [] } satisfies State} use={o.use ?? null} noUse={!!o.noUse} tab="list" onChange={() => {}} />);

describe("common questions page", () => {
  it("says what clients see: nothing, the approved text, or the approved text while a draft waits", () => {
    expect([faq({ shown: null }), faq(), faq({ answer: "New." }), faq({ answer: "New.", waiting_by: "kj@ficium.net" })].map((f) => statusOf(f).label))
      .toEqual(["Not shown", "Shown", "Shown, new draft", "Waiting for approval"]);
    expect([differs(faq()), differs(faq({ topic: "Loans" })), differs(faq({ shown: null }))]).toEqual([false, true, true]);
  });

  it("offers to ask for the drafts that are not waiting yet, to those who may", () => {
    const list = [faq({ id: "a", shown: null }), faq({ id: "b", shown: null }), faq({ id: "c", shown: null, waiting_by: "x@ficium.net" }), faq({ id: "d" })];
    expect(view(list)).toContain("Ask to show all 2 drafts");
    expect(view(list, { change: false })).not.toMatch(/Ask to show|New question/);
  });

  it("never shows counts it doesn't have as zero", () => {
    expect(view([faq()], { use: { a: { opened: 9, asked: 2 } } })).toContain("Then asked Fixie");
    const without = view([faq()], { noUse: true });
    expect(without).toContain("can&#x27;t be shown right now");
    expect(without).not.toContain("Then asked Fixie");
  });
});
