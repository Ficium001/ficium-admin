import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { Use } from "../../api/offers";
import type { Post, Product, State } from "./api";
import { changeRows, differs, fitsWhom, statusOf } from "./describe";
import { OffersView } from "./OffersPage";
import { ReportView, reportCsv, rowsOf } from "./OffersReport";

const counts = { viewed: 200, people: 80, opened: 20, saved: 4, shared: 2, played: 0, finished: 0, asked: 2, answered: 1, accepted: 1, done: 1 };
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
      Category: ["Vehicle", "Vehicle"], Product: ["Vehicle Loan", "Vehicle Loan"], Title: ["A car, new or used", "Other words"], Text: ["Say which car.", "Say which car."], "First photo": ["None", "None"],
      Example: ["MUR 800,000 over 60 months", "MUR 800,000 over 60 months"], "Shown for": ["14 days", "1 day"], From: ["When it is approved", "When it is approved"] });
  });

  it("says whose pay an example fits, as the app does it", () => {
    // 800,000 over 60 months at 9%: 16,607 a month, 40% of 41,518.
    expect(fitsWhom(leasing, 800_000, 60)).toMatch(/About MUR 16,607 a month at the example rate of 9%.*MUR 41,51[78] or more/);
    expect(fitsWhom({ ...leasing, maxPaySharePct: undefined }, 800_000, 60)).toContain("never marks");
    expect(fitsWhom({ ...leasing, productType: "savings_plan" }, 800_000, 60)).toBeNull();
  });

  it("offers writing to those who may, and never shows counts it doesn't have as zero", () => {
    expect(view(state([post()]))).toContain("New offer");
    expect(view(state([post()], { can: { change: false, approve: true } }))).not.toContain("New offer");
    expect(view(state([post()]), "list", { posts: { a: { ...counts, viewed: 90 } }, days: [] })).toContain("Views");
    const without = view(state([post()]), "list", null, true);
    expect(without).toContain("can&#x27;t be shown right now");
    expect(without).not.toContain("Views");
    expect(view(state(), "categories")).toContain("New category");
    expect(view(state([], { can: { change: false, approve: true } }), "categories")).not.toContain("New category");
  });
});

describe("offers reporting", () => {
  const video = { image: "https://media.ficium.net/offers/1.jpg", video: "https://media.ficium.net/offers/1.mp4", alt: "A red car" };
  const s = state([post(), post({ id: "b", title: "A new draft title", shown: { ...shown("2027-01-05T08:00:00Z", "2099-01-19T08:00:00Z"), ...video, title: "See the car" } }), post({ id: "never", shown: null })]);
  const use: Use = { posts: { a: counts, b: { ...counts, viewed: 100, played: 60, finished: 25 }, gone: { ...counts, viewed: 5 } }, days: Array.from({ length: 90 }, (_, i) => ({ day: new Date(Date.UTC(2027, 0, 1 + i)).toISOString().slice(0, 10), viewed: 1, opened: 0, saved: 0, shared: 0, asked: 0 })) };
  const report = (u: Use | null, error?: string) => renderToStaticMarkup(<ReportView state={s} use={u} days={90} onDays={() => {}} error={error} />);

  it("has a row for each offer clients saw, as they saw it, and one for those deleted since", () => {
    expect(rowsOf(s, use).map((r) => [r.title, r.category, r.format, r.viewed])).toEqual([["A car, new or used", "Vehicle", "Text only", 200], ["See the car", "Vehicle", "Video", 100], ["Deleted offers", "Deleted", "Deleted", 5]]);
  });
  it("adds them up, and draws a long period by week", () => {
    const html = report(use);
    for (const x of ["305", "on 240 new phones and browsers", "20% of views", "Week from 1 Jan: 6", "By format", "of the step before"]) expect(html).toContain(x);
    expect(html.match(/weekly-col/g)).toHaveLength(13);
  });
  it("opens each offer on its own page, with its chart and steps and none of the others", () => {
    expect(report(use)).toContain("#offers/report/b");
    const one = renderToStaticMarkup(<ReportView state={s} use={{ ...use, posts: { b: use.posts.b! } }} days={90} onDays={() => {}} one />);
    for (const x of ["weekly-col", "From view to deal", "60 watched three seconds, 25 to the end"]) expect(one).toContain(x);
    expect(one).not.toMatch(/Each offer|By category|Download CSV/);
  });
  it("never shows a failed or empty load as numbers", () => {
    expect(report(null, "The borrower app could not be reached")).toContain("can&#x27;t be shown right now");
    expect(report({ posts: {}, days: [] })).toContain("No client has seen an offer in the last 90 days.");
  });
  it("downloads the same rows with a total", () => {
    const lines = reportCsv(rowsOf(s, use), "90 days").trim().split("\r\n");
    expect(lines).toHaveLength(7);
    expect(lines.at(-1)).toBe('"Total","","","","305","240","60","12","6","60","25","6","3","3","3"');
  });
});
