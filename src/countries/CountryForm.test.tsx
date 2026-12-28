import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { Country } from "../institutions/api";
import { CountryForm } from "./CountriesPage";

const kenya: Country = { country: "KE", name: "Kenya", currency: "KES", status: "draft", apr_label: "APR", apr_note: "", apr_method: "nominal", updated_at: "", live_offers: 0 };
const html = (over: Partial<Country> = {}) => renderToStaticMarkup(<CountryForm c={{ ...kenya, ...over }} onCancel={() => undefined} onDone={() => undefined} />);

describe("the rules of a country", () => {
  it("shows a field for every rule the bank API sends, and no others", () => {
    expect(html()).not.toContain("acceptance_days-KE");
    expect(html({ acceptance_days: 7, late_charges_required: true })).toMatch(/id="acceptance_days-KE"[^>]*value="7"/);
  });
  it("does not ask who reviewed the rules until the country is being opened", () => {
    expect(html()).toContain("status-KE");
    expect(html()).not.toContain("Who reviewed");
  });
});
