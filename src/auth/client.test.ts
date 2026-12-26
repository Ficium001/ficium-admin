import { afterEach, beforeEach, expect, it, vi } from "vitest";

let answers: Record<string, () => Response>;
beforeEach(() => {
  answers = {};
  vi.resetModules();
  vi.stubGlobal("fetch", async (url: string) => {
    if (!answers[url]) throw new TypeError("Failed to fetch");
    return answers[url]();
  });
});
afterEach(() => vi.unstubAllGlobals());

const json = (status: number, body: unknown = {}) => () => new Response(JSON.stringify(body), { status });
async function signedIn() {
  answers["/sso/refresh"] = json(200, { access_token: "a.b.c" });
  const auth = await import("./client");
  await auth.refresh();
  expect(auth.isSignedIn()).toBe(true);
  return auth;
}

it("nobody is signed out because the sign-in service does not answer", async () => {
  const auth = await signedIn();
  answers["/api/team"] = json(401);                 // the token ran out
  answers["/sso/refresh"] = json(502);              // Keycloak is restarting
  expect((await auth.apiFetch("/api/team")).status).toBe(401);
  expect(auth.isSignedIn()).toBe(true);
  delete answers["/sso/refresh"];                   // no network
  await auth.apiFetch("/api/team");
  expect(auth.isSignedIn()).toBe(true);
});

it("the sign-in page shows when the session is over", async () => {
  const auth = await signedIn();
  answers["/api/team"] = json(401);
  answers["/sso/refresh"] = json(401);
  await auth.apiFetch("/api/team");
  expect(auth.isSignedIn()).toBe(false);
});
