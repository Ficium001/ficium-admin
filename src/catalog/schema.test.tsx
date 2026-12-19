import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import seed from "./seed.test-fixture.json";
import { needsApproval, productProblems, quizProblems, type CatalogProduct, type CatalogQuiz } from "./schema";
import { ProductEditor } from "./ProductEditor";
import type { State } from "./api";

const products = seed.products as CatalogProduct[];
const quiz = seed.quiz as CatalogQuiz;
const leasing = () => structuredClone(products.find((p) => p.code === "leasing")!);

describe("catalogue rules in the admin site (same as the admin DB)", () => {
  it("the seed is valid", () => {
    for (const p of products) expect(productProblems(p, products, quiz), p.code).toEqual([]);
    expect(quizProblems(quiz, products)).toEqual([]);
  });
  it("explains what is wrong", () => {
    const p = leasing(); p.minAmount = p.maxAmount + 1;
    expect(productProblems(p, products, quiz).join()).toMatch(/minimum amount is above the maximum/);
    const q = structuredClone(quiz); q.buckets[0]!.products = ["ghost"];
    expect(quizProblems(q, products).join()).toMatch(/unknown product "ghost"/);
  });
  it("switching on and wider limits need a second admin; narrower and wording don't", () => {
    const old = leasing();
    expect(needsApproval(old, { ...old, maxAmount: old.maxAmount + 1 })).toBe(true);
    expect(needsApproval(old, { ...old, minTerm: old.minTerm - 1 })).toBe(true);
    expect(needsApproval({ ...old, active: false }, old)).toBe(true);
    expect(needsApproval(null, old)).toBe(true);
    expect(needsApproval(old, { ...old, maxAmount: old.maxAmount - 1 })).toBe(false);
    expect(needsApproval(old, { ...old, hint: "new words" })).toBe(false);
    expect(needsApproval(null, { ...old, active: false })).toBe(false);
  });
  it("the editor shows a product's questions and preview", () => {
    const state = { products: products.map((doc, i) => ({ code: doc.code, sort: i, doc, version: 1, updated_at: "", updated_by: null })),
      quiz: { doc: quiz, version: 1, updated_at: "", updated_by: null } } as unknown as State;
    const html = renderToStaticMarkup(<ProductEditor row={state.products.find((r) => r.code === "mortgage")!} state={state} onSaved={() => {}} onCancel={() => {}} />);
    expect(html).toContain("What do you want to do?");
    expect(html).toContain("Property price");
    expect(html).toContain("Review and post");
  });
});
