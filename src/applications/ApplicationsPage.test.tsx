import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { Provision, adminProblem, adminsValid, regulatorLabel } from "./ApplicationsPage";
import type { Application } from "./api";

const app = (over: Partial<Application> = {}): Application => ({
  request_id: "a", reference: "AB12CD34EF", institution_name: "ZZ Bank", institution_type: "commercial_bank", country: "MU",
  reg_number: null, regulator: null, website: null, contact_name: "Ada Lovelace", contact_email: "ada@zzbank.mu",
  contact_phone: null, contact_role: null, second_admin_name: "Grace Hopper", second_admin_email: "grace@zzbank.mu",
  admin_domain_warning: null, provisioned_admins: null, message: null, status: "approved", verified_at: null,
  reviewed_at: null, review_note: null, provisioned_at: null, contract_reference: null, institution_id: null,
  created_at: "2026-12-03T16:00:00Z", ...over,
});
const html = (a: Application) => renderToStaticMarkup(<Provision a={a} onCancel={() => undefined} onDone={() => undefined} />);
const ADA = { name: "Ada Lovelace", email: "ada@zzbank.mu" }, GRACE = { name: "Grace Hopper", email: "grace@zzbank.mu" };

describe("Creating the bank: its administrators", () => {
  it("starts with the application's two administrators, primary first", () => {
    const h = html(app());
    expect(h).toContain("Administrators (2)");
    expect(h).toMatch(/Primary administrator: name.*value="Ada Lovelace".*value="ada@zzbank.mu".*Administrator 2: name.*value="Grace Hopper".*value="grace@zzbank.mu"/s);
    expect(h).toContain("Add an administrator");
    expect(h).not.toContain("Remove");          // never fewer than two
  });

  it("leaves the second one empty when the application has none", () => {
    expect(html(app({ second_admin_name: null, second_admin_email: null }))).toMatch(/Administrator 2: name.*value=""/s);
  });

  it("explains that the bank's admins add their own staff", () => {
    expect(html(app())).toContain("add their own staff in the portal");
  });

  it("checks each administrator", () => {
    expect(adminProblem([ADA, { name: "", email: "" }], 1)).toBe("Enter a name and a work email");
    expect(adminProblem([ADA, { name: "G", email: "g@zz.mu" }], 1)).toBe("Name is too short");
    expect(adminProblem([ADA, { name: "Grace Hopper", email: "nope" }], 1)).toBe("Email is not valid");
    expect(adminProblem([ADA, { name: "Ada Two", email: "ada@zzbank.mu" }], 1)).toBe("Same email as another administrator");
    expect(adminProblem([ADA, GRACE], 1)).toBeNull();
  });

  it("needs 2 to 10 valid, different people", () => {
    expect(adminsValid([ADA])).toBe(false);
    expect(adminsValid([ADA, GRACE])).toBe(true);
    expect(adminsValid([ADA, GRACE, { name: "Alan Turing", email: "alan@zzbank.mu" }])).toBe(true);
    expect(adminsValid(Array.from({ length: 11 }, (_, i) => ({ name: `Person ${i}`, email: `p${i}@zz.mu` })))).toBe(false);
  });
});

describe("Regulator", () => {
  it("shows the catalog name with its code", () => {
    expect(regulatorLabel({ regulator: "BOM", regulator_name: "Bank of Mauritius" })).toBe("Bank of Mauritius (BOM)");
    expect(regulatorLabel({ regulator: "BOM", regulator_name: null })).toBe("BOM");
    expect(regulatorLabel({ regulator: null })).toBe("");
  });
});
