import { describe, expect, it, vi } from "vitest";
import { makeHandler } from "../_lib/settings.js";
import { route } from "../kyc.js";
import { res, fakeAdmin as harness, staffOk } from "./admin-harness.js";

const VIEW = { v: { actor: "kj@ficium.net", can: { change: true, approve: true }, settings: [], requests: [], history: [] } };
const ID = "0193f7a0-0000-7000-8000-000000000001";
const fakeAdmin = () => harness({ "api.settings_view": VIEW });
const post = (body: unknown) => ({ method: "POST", headers: {}, body, query: {} }) as never;

describe("app settings API", () => {
  it("a safer change is applied and pushed to the app at once", async () => {
    const db = fakeAdmin(); const kick = vi.fn(async () => undefined); const r = res();
    await makeHandler({ requireStaff: staffOk(), withAdmin: db.withAdmin, kick })(
      post({ op: "set", key: "security.app_idle_lock_minutes", value: 10, version: 1, reason: "tighten for go-live" }), r);
    expect(r.code).toBe(200);
    expect(db.calls[0]).toEqual({ sql: expect.stringContaining("api.config_set"), params: ["security.app_idle_lock_minutes", "10", 1, "tighten for go-live"] });
    expect(kick).toHaveBeenCalledOnce();
  });

  it("a less-safe change is a request: nothing pushed until approved", async () => {
    const db = fakeAdmin(); const kick = vi.fn(async () => undefined); const r = res();
    await makeHandler({ requireStaff: staffOk(), withAdmin: db.withAdmin, kick })(
      post({ op: "request", key: "kyc.countries", value: ["Mauritius", "India"], version: 2, reason: "only markets we serve" }), r);
    expect(db.calls[0]!.sql).toContain("api.config_change_request");
    expect(db.calls[0]!.params![1]).toBe('["Mauritius","India"]');
    expect(kick).not.toHaveBeenCalled();
  });

  it("approval pushes the change; reject needs a reason", async () => {
    const db = fakeAdmin(); const kick = vi.fn(async () => undefined); const h = makeHandler({ requireStaff: staffOk(), withAdmin: db.withAdmin, kick });
    const r1 = res(); await h(post({ op: "approve", id: ID, version: 1 }), r1);
    expect(db.calls[0]!.sql).toContain("api.config_change_approve"); expect(kick).toHaveBeenCalledOnce();
    const r2 = res(); await h(post({ op: "reject", id: ID, version: 1, note: "no" }), r2);
    expect(r2.code).toBe(400);
  });

  it("refuses bad input before touching the database", async () => {
    const db = fakeAdmin(); const h = makeHandler({ requireStaff: staffOk(), withAdmin: db.withAdmin, kick: async () => undefined });
    for (const body of [
      { op: "set", key: "DROP TABLE", value: 1, version: 1, reason: "a long enough reason" },
      { op: "set", key: "security.app_idle_lock_minutes", value: { x: 1 }, version: 1, reason: "a long enough reason" },
      { op: "set", key: "security.app_idle_lock_minutes", value: 5, version: 1, reason: "short" },
      { op: "set", key: "security.app_idle_lock_minutes", value: 5, reason: "a long enough reason" },
      { op: "nuke", key: "security.app_idle_lock_minutes", value: 5, version: 1, reason: "a long enough reason" },
      { op: "approve", id: "not-a-uuid", version: 1 },
    ]) {
      const r = res(); await h(post(body), r);
      expect(r.code).toBe(400);
    }
    expect(db.calls).toEqual([]);
  });

  it("is served from the shared /api/kyc file as ?module=settings", async () => {
    const kyc = vi.fn(), releases = vi.fn(), marketplace = vi.fn(), settings = vi.fn();
    const h = route(kyc, releases, marketplace, settings);
    h({ query: { module: "settings" } } as never, {} as never);
    expect(settings).toHaveBeenCalledOnce(); expect(kyc).not.toHaveBeenCalled();
  });
});
