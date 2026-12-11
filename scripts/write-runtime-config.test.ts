import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const script = fileURLToPath(new URL("./write-runtime-config.mjs", import.meta.url));

function run(site: string | undefined, auth?: string) {
  const dir = mkdtempSync(join(tmpdir(), "cfg-"));
  const env: Record<string, string> = { PATH: process.env.PATH ?? "" };
  if (site !== undefined) env.ADMIN_SITE = site;
  if (auth !== undefined) env.ADMIN_AUTH = auth;
  try {
    execFileSync("node", [script, dir], { env, stdio: "pipe" });
    return readFileSync(join(dir, "config.js"), "utf8");
  } catch {
    return null;
  }
}

describe("write-runtime-config", () => {
  it("writes the site", () => {
    expect(run("portal")).toContain('{"site":"portal"}');
    expect(run("app")).toContain('{"site":"app"}');
  });
  it("refuses a missing or unknown site", () => {
    expect(run(undefined)).toBeNull();
    expect(run("admin")).toBeNull();
  });
  it("writes no sign-in mode: staff always sign in through Keycloak", () => {
    expect(run("portal", "keycloak")).toContain('{"site":"portal"}');
    expect(run("app", "ficium-auth")).toContain('{"site":"app"}');
  });
});
