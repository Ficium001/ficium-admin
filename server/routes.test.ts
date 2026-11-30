// @vitest-environment node
import { readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// Static check only (no import of ROUTES, so no handler module is loaded):
// every top-level api/*.ts handler must be listed in server/routes.ts, or it
// would silently stop being served once Vercel is retired.
describe("server routes", () => {
  it("lists every api/*.ts handler", async () => {
    const apiDir = fileURLToPath(new URL("../api/", import.meta.url));
    const handlers = readdirSync(apiDir)
      .filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"))
      .map((f) => `/api/${f.replace(/\.ts$/, "")}`)
      .sort();
    const { readFile } = await import("node:fs/promises");
    const src = await readFile(fileURLToPath(new URL("./routes.ts", import.meta.url)), "utf8");
    const listed = [...src.matchAll(/"(\/api\/[a-z0-9-]+)":/g)].map((m) => m[1]).sort();
    expect(listed).toEqual(handlers);
  });
});
