import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { Use } from "../../api/offers";
import type { Post, Product, State } from "./api";
import { changeRows, differs, fitsWhom, statusOf } from "./describe";
import { OffersView } from "./OffersPage";

const NOW = Date.parse("2027-01-10T08:00:00Z");
const draft = { category: "vehicle", product: "leasing", title: "A car, new or used", text: "Say which car.", amount: 800_000, term: 60, days: 14 };
const shown = (from: string, until: string) => ({ ...draft, from, until });
const post = (o: Partial<Post> = {}): Post => ({ ...draft, id: "a", country: "MU", version: 1, shown: shown("2027-01-05T08:00:00Z", "2099-01-19T08:00:00Z"), note: null,
  waiting_by: null, waiting_since: null, mine: false, edited_by_me: false, updated_at: "2027-01-05T08:00:00Z", updated_by: "kj@ficium.net", ...o });
const leasing: Product = { code: "leasing", label: "Vehicle Loan", productType: "leasing", active: true, minAmount: 100_000, maxAmount: 5_000_000, defaultAmount: 800_000, minTerm: 12, maxTerm: 60, defaultTerm: 48, maxPaySharePct: 40 };
const state = (posts: Post[] = [], o: Partial<State> = {}): State => ({ actor: "kj@ficium.net", can: { change: true, approve: true }, categories: [{ code: "vehicle", label: "Vehicle", used: 1 }, { code: "home", label: "Home", used: 0 }],
  products: [leasing], posts, history: [], ...o });
const view = (s: State, tab = "list", use: Use | null = null, noUse = false) => renderToStaticMarkup(<OffersView state={s} use={use} noUse={noUse} tab={tab} onChange={() => {}} />);

describe("offers page", () => {
  it("says what clients see of each one", () => {
    const label = (p: Post, s = state()) => statusOf(p, s, NOW).label;
    expect(label(post({ shown: null }))).toBe("Draft");
    expect(label(post())).toBe("On show");
    expect(label(post({ title: "Other words" }))).toBe("On show, new draft");
    expect(label(post({ title: "Other words", waiting_by: "kj@ficium.net" }))).toBe("Waiting for approval");
    expect(label(post({ shown: shown("2027-02-01T00:00:00Z", "2027-02-08T00:00:00Z") }))).toBe("Starts later");
    expect(label(post({ shown: shown("2026-12-01T00:00:00Z", "2026-12-15T00:00:00Z") }))).toBe("Ended");
    // The app leaves it out, whatever its days.
    expect(label(post(), state([], { products: [{ ...leasing, active: false }] }))).toBe("Hidden: product is off");
    expect([differs(post()), differs(post({ days: 7 })), differs(post({ shown: null }))]).toEqual([false, true, true]);
  });

  it("shows the approver every field in words, with what clients see now", () => {
    const rows = changeRows(post({ days: 1, title: "Other words" }), state());
    expect(Object.fromEntries(rows.map((r) => [r.field, [r.before, r.after]]))).toEqual({
      Category: ["Vehicle", "Vehicle"], Product: ["Vehicle Loan", "Vehicle Loan"], Title: ["A car, new or used", "Other words"], Text: ["Say which car.", "Say which car."], Picture: ["None", "None"],
      Example: ["MUR 800,000 over 60 months", "MUR 800,000 over 60 months"], "Shown for": ["14 days", "1 day"], From: ["When it is approved", "When it is approved"] });
  });

  it("says whose pay an example fits, as the app does it", () => {
    // 800,000 over 60 months at 9%: 16,607 a month, 40% of 41,518.
    expect(fitsWhom(leasing, 800_000, 60)).toMatch(/About MUR 16,607 a month at the example rate of 9%.*MUR 41,51[78] or more/);
    expect(fitsWhom({ ...leasing, maxPaySharePct: undefined }, 800_000, 60)).toContain("never under");
    expect(fitsWhom({ ...leasing, productType: "savings_plan" }, 800_000, 60)).toBeNull();
  });

  it("offers writing to those who may, and never shows counts it doesn't have as zero", () => {
    expect(view(state([post()]))).toContain("New offer");
    expect(view(state([post()], { can: { change: false, approve: true } }))).not.toContain("New offer");
    expect(view(state([post()]), "list", { a: { opened: 9, asked: 2, answered: 1, accepted: 1, done: 0 } })).toContain("Requests");
    const without = view(state([post()]), "list", null, true);
    expect(without).toContain("can&#x27;t be shown right now");
    expect(without).not.toContain("Deals done");
    expect(view(state(), "categories")).toContain("New category");
    expect(view(state([], { can: { change: false, approve: true } }), "categories")).not.toContain("New category");
  });
});
