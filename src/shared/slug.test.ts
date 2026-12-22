import { describe, expect, it } from "vitest";
import { bankHost } from "./slug";

describe("bankHost", () => {
  it("site: UAT admin shows the UAT bank address", () => {
    expect(bankHost("absa", "admin-portal-uat.ficium.net")).toBe("absa.portal-uat.ficium.net");
    expect(bankHost("absa", "admin-portal.ficium.net")).toBe("absa.portal.ficium.net");
  });

});
