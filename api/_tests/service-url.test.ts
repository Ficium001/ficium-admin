import { describe, it, expect } from "vitest";
import { isAllowedServiceUrl, runsOn } from "../_lib/service-url.js";
import { appEndpointProblem } from "../_lib/app-endpoint.js";

const ok = (s: string) => isAllowedServiceUrl(new URL(s));

describe("service URLs", () => {
  it("allows https anywhere and http only to localhost or a Railway private host", () => {
    expect(ok("https://auth-uat.ficium.net")).toBe(true);
    expect(ok("http://ficium-api.railway.internal:8080/api/internal")).toBe(true);
    expect(ok("http://localhost:3000")).toBe(true);
    expect(ok("http://ficium-api.up.railway.app")).toBe(false);
    expect(ok("http://evil.railway.internal.example.com")).toBe(false);
    expect(ok("http://a.b.railway.internal")).toBe(false);
    expect(ok("ftp://ficium-api.railway.internal")).toBe(false);
    expect(ok("https://user:pw@auth-uat.ficium.net")).toBe(false);
  });

  it("accepts the borrower API on the private network", () => {
    expect(appEndpointProblem({ APP_ADMIN_SYNC_URL: "http://ficium-api.railway.internal:8080/api/internal" })).toBeNull();
    expect(appEndpointProblem({ APP_ADMIN_SYNC_URL: "http://ficium-api.up.railway.app/api/internal" })).toMatch(/https/);
  });

  it("names the host from Railway's own variable", () => {
    expect(runsOn({ RAILWAY_ENVIRONMENT: "production" })).toBe("Railway");
    expect(runsOn({})).toBe("Vercel");
  });
});
