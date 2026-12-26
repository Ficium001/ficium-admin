import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { Modules, moduleCount } from "./InstitutionsPage";
import type { Institution, Module } from "./api";

const catalog: Module[] = [
  { module_code: "AUTOBID", name: "Autobid", description: null, billing_model: "flat", in_every_package: false },
  { module_code: "DEALS", name: "Deals", description: null, billing_model: "flat", in_every_package: true },
  { module_code: "DOC_TEMPLATES", name: "Document templates", description: null, billing_model: "flat", in_every_package: false },
];
const bank = (entitlements: Institution["entitlements"]) => ({ institution_id: "b1", name: "ABSA", entitlements }) as Institution;
const granted = (module_code: string, status = "active") => ({ module_code, status, plan_tier: "standard", valid_to: null });
const rows = (inst: Institution, busy = false) => renderToStaticMarkup(<Modules inst={inst} catalog={catalog} busy={busy} onDone={() => undefined} />)
  .split("<tr").slice(2).map((r) => r.slice(r.indexOf(">") + 1).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim());

describe("A bank's modules", () => {
  it("Deals is in every package: a bank with nothing granted has it, and there is nothing to change", () => {
    const [autobid, deals] = rows(bank([]));
    expect(deals).toMatch(/^Deals DEALS In every package — No end date$/);
    expect(autobid).toMatch(/^Autobid AUTOBID Not granted — — Change$/);
  });

  it("an old row for Deals, whatever it says, changes nothing", () => {
    expect(rows(bank([granted("DEALS", "suspended")]))[1]).toContain("In every package");
  });

  it("counts what the bank has, once each", () => {
    expect(moduleCount(bank([]), catalog)).toBe(1);
    expect(moduleCount(bank([granted("AUTOBID"), granted("DEALS"), granted("DOC_TEMPLATES", "suspended")]), catalog)).toBe(2);
  });
});
