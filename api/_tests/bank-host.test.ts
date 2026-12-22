import { describe, expect, it, afterEach } from "vitest";
import { rows } from "../_lib/change.js";

describe("bank sign-in address follows the environment", () => {
  afterEach(() => { delete process.env.BANK_HOST_SUFFIX; });

  it("api: the approval card uses BANK_HOST_SUFFIX", () => {
    process.env.BANK_HOST_SUFFIX = ".portal-uat.ficium.net";
    const r = rows("institution.move_to_own_realm", { portal_slug: "absa" }, { active_members: 3 });
    expect(r[0].after).toBe("absa.portal-uat.ficium.net (own rules)");
  });

  it("api: defaults to the live address", () => {
    const r = rows("institution.move_to_own_realm", { portal_slug: "absa" }, { active_members: 3 });
    expect(r[0].after).toBe("absa.portal.ficium.net (own rules)");
  });
});
