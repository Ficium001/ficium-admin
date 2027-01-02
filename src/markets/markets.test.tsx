import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { inCountry, splitCountry } from "../catalog/address";
import { needsApproval, productProblems, type CatalogProduct, type CatalogQuiz } from "../catalog/schema";
import seed from "../catalog/seed.test-fixture.json";
import type { Country, Request, Rules } from "./api";
import { changes, consequence, title } from "./describe";
import { EditCountry, problem } from "./MarketsPage";
import { COUNTRY_NAMES, WORLD } from "./world";

const rules: Rules = { name: "Kenya", timezone: "Africa/Nairobi", id_name: "national ID card", dial_code: "254", mobile_lengths: [9], mobile_starts: ["7", "1"], mobile_example: "7XX XXXXXX", ordinary_salary: 80000 };
const kenya: Country = { country: "KE", currency: "KES", rules, status: "draft", version: 2, opened_at: null, updated_at: "", updated_by: null, missing: ["a product on offer"], products: 17, offered: 0 };
const asked = (over: Partial<Request>): Request => ({ id: "1", country: "KE", name: "Kenya", currency: "KES", new_rules: rules, new_status: "live", old_rules: rules, old_status: "live", reason: "",
  status: "pending", maker: "", checker: null, decision_note: null, created_at: "", expires_at: "", decided_at: null, version: 1, mine: false, ...over });

describe("the rules of a country", () => {
  it("says what is wrong before anything is sent", () => {
    expect(problem(rules)).toBeNull();
    expect(problem({ ...rules, dial_code: null, mobile_lengths: null, mobile_example: null, ordinary_salary: null })).toBeNull();   // still being set up
    expect(problem({ ...rules, mobile_example: "7XX XXX" })).toMatch(/has 6 digits/);
    expect(problem({ ...rules, mobile_example: "5XX XXXXXX" })).toMatch(/must start with 7 or 1/);
    expect(problem({ ...rules, mobile_lengths: [NaN] })).toMatch(/4 to 14/);
    expect(problem({ ...rules, timezone: "Nairobi" })).toMatch(/Africa\/Nairobi/);
  });
  it("can be opened only from being set up, and paused only once open", () => {
    const html = (c: Country) => renderToStaticMarkup(<EditCountry c={c} onCancel={() => undefined} onDone={() => undefined} />);
    expect(html(kenya)).toContain("Being set up"); expect(html(kenya)).not.toContain(">Paused<"); expect(html(kenya)).toContain("Missing: a product on offer");
    const open = html({ ...kenya, status: "live", opened_at: "2027-01-10", missing: [] });
    expect(open).toContain(">Paused<"); expect(open).not.toContain("Being set up"); expect(open).toContain("Ask for approval");
  });
  it("tells the second admin what changes and what follows", () => {
    const open = asked({ old_status: "draft" });
    expect(title(open)).toBe("Open Kenya"); expect(consequence(open)).toMatch(/can sign up/); expect(changes(open)).toEqual([{ field: "Status", before: "Being set up", after: "Open" }]);
    const salary = asked({ new_rules: { ...rules, ordinary_salary: 90000 } });
    expect(title(salary)).toBe("Rules of Kenya"); expect(consequence(salary)).toMatch(/score/);
    expect(changes(salary)).toEqual([{ field: "Ordinary monthly salary", before: "KES 80,000", after: "KES 90,000" }]);
    expect(title(asked({ new_status: "paused" }))).toBe("Pause Kenya"); expect(title(asked({ old_status: "paused" }))).toBe("Reopen Kenya");
  });
});

describe("what a new country is filled with", () => {
  it("is accepted as it is, for every country", () => {
    expect(COUNTRY_NAMES.length).toBeGreaterThan(200);
    for (const [c, name] of COUNTRY_NAMES) {
      const [currency, timezone, dial_code, mobile_lengths, mobile_example] = WORLD[c]!;
      expect(currency, c).toMatch(/^[A-Z]{3}$/); expect(dial_code, c).toMatch(/^[1-9]\d{0,3}$/); expect(mobile_example.length, c).toBeLessThanOrEqual(20);
      expect(() => new Intl.DateTimeFormat("en", { timeZone: timezone }), c).not.toThrow();
      expect(problem({ name, timezone, dial_code, mobile_lengths: [...mobile_lengths], mobile_example, mobile_starts: [], id_name: "ID", ordinary_salary: null }), c).toBeNull();
    }
  });
});

describe("products of another country", () => {
  const products = seed.products as CatalogProduct[], quiz = seed.quiz as CatalogQuiz;
  const kes = products.map((p) => ({ ...p, ...(p.currencies && { currencies: p.currencies.map((c) => (c === "MUR" ? "KES" : c)) }) }));
  it("are checked in that country's money", () => {
    for (const p of kes) expect(productProblems(p, kes, quiz, "KES"), p.code).toEqual([]);
    const loan = kes.find((p) => p.code === "leasing")!;
    expect(productProblems({ ...loan, currencies: ["MUR", "KES"] }, kes, quiz, "KES").join()).toMatch(/choose from KES, USD/);
    expect(productProblems({ ...loan, currencies: ["USD"] }, kes, quiz, "KES").join()).toMatch(/keep KES/);
    expect(needsApproval({ ...loan, currencies: undefined }, { ...loan, currencies: ["KES"] }, "KES")).toBe(false);
  });
  it("keep their country at the end of the address", () => {
    expect(inCountry("products/edit/leasing", "KE")).toBe("products/edit/leasing/KE"); expect(inCountry("products/list", "MU")).toBe("products/list");
    expect(splitCountry(["products", "edit", "leasing", "KE"])).toEqual({ country: "KE", parts: ["products", "edit", "leasing"] });
    expect(splitCountry(["products"])).toEqual({ country: "MU", parts: ["products"] });
  });
});
