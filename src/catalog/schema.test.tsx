import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import seed from "./seed.test-fixture.json";
import { needsApproval, productProblems, quizProblems, type CatalogProduct, type CatalogQuiz } from "./schema";
import { ProductEditor } from "./ProductEditor";
import { lines, shownText } from "./ListBox";
import { describe as describeChange } from "./describe";
import type { Request, State } from "./api";

const products = seed.products as CatalogProduct[];
const quiz = seed.quiz as CatalogQuiz;
const leasing = () => structuredClone(products.find((p) => p.code === "leasing")!);

describe("catalogue rules in the admin site (same as the admin DB)", () => {
  it("the seed is valid", () => {
    for (const p of products) expect(productProblems(p, products, quiz, "MUR"), p.code).toEqual([]);
    expect(quizProblems(quiz, products, "MUR")).toEqual([]);
  });
  it("explains what is wrong", () => {
    const p = leasing(); p.minAmount = p.maxAmount + 1;
    expect(productProblems(p, products, quiz, "MUR").join()).toMatch(/minimum amount is above the maximum/);
    const q = structuredClone(quiz); q.buckets[0]!.products = ["ghost"];
    expect(quizProblems(q, products, "MUR").join()).toMatch(/unknown product "ghost"/);
  });
  it("switching on and wider limits need a second admin; narrower and wording don't", () => {
    const old = leasing();
    expect(needsApproval(old, { ...old, maxAmount: old.maxAmount + 1 }, "MUR")).toBe(true);
    expect(needsApproval(old, { ...old, minTerm: old.minTerm - 1 }, "MUR")).toBe(true);
    expect(needsApproval({ ...old, active: false }, old, "MUR")).toBe(true);
    expect(needsApproval(null, old, "MUR")).toBe(true);
    expect(needsApproval(old, { ...old, maxAmount: old.maxAmount - 1 }, "MUR")).toBe(false);
    expect(needsApproval(old, { ...old, hint: "new words" }, "MUR")).toBe(false);
    expect(needsApproval(null, { ...old, active: false }, "MUR")).toBe(false);
  });
  it("raising how much of the pay loans may take needs a second admin; lowering it or taking it away doesn't", () => {
    const old = { ...leasing(), maxPaySharePct: 40 };
    expect([45, 40, 30, undefined].map((maxPaySharePct) => needsApproval(old, { ...old, maxPaySharePct }, "MUR"))).toEqual([true, false, false, false]);
    expect(needsApproval(leasing(), old, "MUR")).toBe(true);
    expect(productProblems({ ...old, maxPaySharePct: 5 }, products, quiz, "MUR").join()).toMatch(/maxPaySharePct/);
    expect(describeChange({ new_doc: old, current_doc: leasing() } as Request).join()).toContain("not checked → 40%");
  });
  it("a product on offer needs its info page, and says what is missing from it", () => {
    const { info, ...without } = leasing();
    expect(productProblems(without, products, quiz, "MUR").join()).toMatch(/write its info page before offering it/);
    expect(productProblems({ ...without, active: false }, products, quiz, "MUR")).toEqual([]);
    expect(productProblems({ ...without, info: { ...info!, rules: [] } }, products, quiz, "MUR").join()).toMatch(/info › rules: write at least one line/);
    expect(productProblems({ ...without, info: { ...info!, checkedOn: "2026-02-30" } }, products, quiz, "MUR").join()).toMatch(/which day it was checked/);
  });
  it("other currencies: a price split can have them, a loan follows the client's pay", () => {
    const deposit = products.find((p) => p.code === "fixed_deposit")!;
    expect(deposit.currencies).toEqual(["MUR", "USD", "EUR", "GBP"]);
    expect(leasing()).toMatchObject({ currencies: ["MUR", "USD", "EUR", "GBP"], currencyRule: "pay" });
    expect(productProblems({ ...leasing(), currencies: ["USD"] }, products, quiz, "MUR").join()).toMatch(/keep MUR/);
    expect(productProblems({ ...deposit, currencyRule: "pay" }, products, quiz, "MUR").join()).toMatch(/only a loan, a card or an overdraft/);
    const card = products.find((p) => p.code === "credit_card")!;
    expect(productProblems({ ...card, currencies: ["MUR", "USD"] }, products, quiz, "MUR").join()).toMatch(/need an amount question/);
    // Opening it to more takes a second admin; closing it doesn't.
    for (const currencyRule of ["pay_or_mur", "any", undefined] as const) expect(needsApproval(leasing(), { ...leasing(), currencyRule }, "MUR")).toBe(true);
    expect(needsApproval({ ...leasing(), currencyRule: "any" }, leasing(), "MUR")).toBe(false);
    expect(needsApproval(leasing(), { ...leasing(), currencies: ["MUR", "USD", "EUR", "GBP", "ZAR"] }, "MUR")).toBe(true);
    expect(needsApproval(leasing(), { ...leasing(), currencies: ["MUR"], currencyRule: undefined }, "MUR")).toBe(false);
    expect(productProblems({ ...deposit, currencies: [] }, products, quiz, "MUR").join()).toMatch(/choose at least one currency/);
    expect(productProblems({ ...deposit, currencies: ["USD"] }, products, quiz, "MUR")).toEqual([]);
  });
  it("the approver is told when a request also changes the info page", () => {
    const old = leasing(), next = { ...leasing(), maxAmount: 9_000_000 };
    const told = (new_doc: CatalogProduct) => describeChange({ new_doc, current_doc: old } as Request).join();
    expect(told(next)).not.toMatch(/info page/);
    expect(told({ ...next, info: { ...old.info!, about: "Other words." } })).toMatch(/Also changes the info page/);
  });
  it("a one-per-line box keeps a space and a new line while they are typed", () => {
    const show = (v: string[]) => v.join("\n");
    for (const typed of ["New ", "New kitchen\n", "\n\nRoof"]) expect(shownText(typed, lines(typed), lines, show)).toBe(typed);
    expect(shownText("typed for another question", ["Roof"], lines, show)).toBe("Roof"); // the value changed underneath, e.g. moved up
  });
  it("the editor shows a product's questions and preview", () => {
    const state = { products: products.map((doc, i) => ({ code: doc.code, sort: i, doc, version: 1, updated_at: "", updated_by: null })),
      quiz: { doc: quiz, version: 1, updated_at: "", updated_by: null } } as unknown as State;
    const html = renderToStaticMarkup(<ProductEditor row={state.products.find((r) => r.code === "mortgage")!} state={state} onSaved={() => {}} onCancel={() => {}} />);
    expect(html).toContain("What do you want to do?");
    expect(html).toContain("Property price");
    expect(html).toContain("Review and post");
    expect(html).toContain("Your loan repayments together can take at most half of your pay before deductions.");
    expect(html).toContain("Title deed or sale agreement");
  });
});
