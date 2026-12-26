import { describe, expect, it } from "vitest";
import { acrossCopies, bankEnv, ownBanks, traffic } from "../_lib/bank-apis.js";
import { PortalApiError, type PortalCall } from "../_lib/portal-call.js";

const ENV = { BANKS_OWN_API: "blue,coral", BANK_API_URL: "https://{bank}-api.example.net", BANK_KEY_ROOT: "r".repeat(40) };
const SHARED = "i-old", BLUE = "i-blue", CORAL = "i-coral";

/** Three copies; each answers from its own table, records what it was asked, and can be down. */
function world(over: Record<string, Record<string, any>> = {}, env: Record<string, string | undefined> = ENV) {
  const log: string[] = [], down = new Set<string>();
  const inst = (id: string, name: string, approved = true) => ({ institution_id: id, name, approved });
  const data: Record<string, Record<string, any>> = {
    shared: { "institutions.list": [inst(SHARED, "Old Bank")], "doc_types.list": [{ id: "s1", code: "licence", documents: 1 }], ...over.shared },
    blue:   { "institutions.list": [inst(BLUE, "Blue Bay Bank")], "doc_types.list": [{ id: "b1", code: "licence", documents: 2 }], ...over.blue },
    coral:  { "institutions.list": [inst(CORAL, "Coral Bank", false)], "doc_types.list": [{ id: "c1", code: "licence", documents: 0 }], ...over.coral },
  };
  const copy = (name: string): PortalCall => async (_path, body) => {
    const op = String(body.op), args = body.args as any;
    log.push(`${name}:${op}${args?.doc_type_id ? `(${args.doc_type_id})` : ""}`);
    if (down.has(name)) throw new PortalApiError(502, "unreachable", "The portal could not be reached. Nothing was changed");
    const v = data[name][op];
    if (v instanceof Error) throw v;
    return v ?? { by: name };
  };
  const call = acrossCopies(copy("shared"), (e) => copy(/\/\/([a-z]+)-api/.exec(e.PORTAL_API_URL!)![1]), env);
  const q = (op: string, args: any = {}) => call("query", { op, args }, "tok");
  const c = (op: string, args: any = {}) => call("commands", { op, command_id: "x", args }, "tok");
  return { q, c, log, down };
}
const names = (rows: any[]) => rows.map((r) => r.name);

describe("banks on their own copy, from the admin site", () => {
  it("with none, every call goes to the shared portal, as before", async () => {
    const w = world({}, {});
    await w.q("institutions.list"); await w.c("doc_type.set");
    expect(w.log).toEqual(["shared:institutions.list", "shared:doc_type.set"]);
  });

  it("each copy has its own address and key", () => {
    const a = bankEnv("blue", ENV), b = bankEnv("coral", ENV);
    expect(a.PORTAL_API_URL).toBe("https://blue-api.example.net");
    expect(a.ADMIN_PORTAL_SIGNING_KEY).toMatch(/^[0-9a-f]{64}$/);
    expect(a.ADMIN_PORTAL_SIGNING_KEY).not.toBe(b.ADMIN_PORTAL_SIGNING_KEY);
    expect(() => bankEnv("blue", { ...ENV, BANK_API_URL: "https://api.example.net" })).toThrow("BANK_API_URL");
    expect(() => bankEnv("blue", { ...ENV, BANK_KEY_ROOT: "short" })).toThrow("BANK_KEY_ROOT");
    expect(() => ownBanks({ BANKS_OWN_API: "Blue Bank" })).toThrow("not a bank");
  });

  it("lists every bank, wherever it is kept; those to approve first", async () => {
    expect(names(await world().q("institutions.list"))).toEqual(["Coral Bank", "Blue Bay Bank", "Old Bank"]);
  });

  it("what a bank left behind when it moved is not shown twice", async () => {
    const w = world({ shared: { "institutions.list": [{ institution_id: BLUE, name: "Blue, before", approved: true }, { institution_id: SHARED, name: "Old Bank", approved: true }] } });
    expect(names(await w.q("institutions.list"))).toEqual(["Coral Bank", "Blue Bay Bank", "Old Bank"]);
  });

  it("a list never leaves a bank out quietly", async () => {
    const w = world(); w.down.add("coral");
    await expect(w.q("compliance.overview")).rejects.toThrow("The own portal of coral could not be reached");
  });

  it("one bank's page asks that bank's copy, and only that one once it is known", async () => {
    const w = world();
    expect(await w.q("institution.products", { institution_id: BLUE })).toEqual({ by: "blue" });
    w.log.length = 0;
    expect(await w.c("institution.suspend", { institution_id: BLUE })).toEqual({ by: "blue" });
    expect(await w.c("institution.suspend", { institution_id: CORAL })).toEqual({ by: "coral" });
    expect(w.log).toEqual(["blue:institution.suspend", "coral:institution.suspend"]);
    expect(await w.c("institution.suspend", { institution_id: SHARED })).toEqual({ by: "shared" });
  });

  it("while a copy is down, a bank nobody else claims is not guessed to be shared", async () => {
    const w = world(); w.down.add("coral");
    await expect(w.c("institution.suspend", { institution_id: CORAL })).rejects.toMatchObject({ status: 502 });
    expect(w.log).not.toContain("shared:institution.suspend");
    expect(await w.c("institution.suspend", { institution_id: BLUE })).toEqual({ by: "blue" });
  });

  it("a document type is named by its code: every copy numbers its own", async () => {
    const w = world();
    await w.c("document.register", { institution_id: BLUE, doc_type_id: "s1" });
    expect(w.log).toContain("blue:document.register(b1)");
    await expect(world({ blue: { "doc_types.list": [] } }).c("document.register", { institution_id: BLUE, doc_type_id: "s1" })).rejects.toMatchObject({ code: "doc_type_missing" });
  });

  it("a rule for all goes to every copy, the shared one last", async () => {
    const w = world();
    await w.c("doc_type.set", { code: "licence" });
    await w.c("commission.set", { product_code: null });
    expect(w.log).toEqual(["blue:doc_type.set", "coral:doc_type.set", "shared:doc_type.set", "blue:commission.set", "coral:commission.set", "shared:commission.set"]);
  });

  it("stuck half way: says so, leaves the shared one untouched, and the second try finishes", async () => {
    const w = world(); w.down.add("coral");
    await expect(w.c("market.set", { country: "MU" })).rejects.toThrow("what is already done is not done twice");
    expect(w.log).toEqual(["blue:market.set", "coral:market.set"]);
    const again = world({ blue: { "market.set": new PortalApiError(409, "unchanged", "Nothing would change.") } });
    await again.c("market.set", { country: "MU" });
    expect(again.log.at(-1)).toBe("shared:market.set");
  });

  it("a fee for one bank goes to that bank only", async () => {
    const w = world();
    expect(await w.c("commission.set", { institution_id: CORAL })).toEqual({ by: "coral" });
    expect(w.log).not.toContain("shared:commission.set");
  });

  it("the default fees are shown once, each bank's own beside them", async () => {
    const d = (id: string) => ({ rule_id: id, institution_id: null });
    const w = world({ shared: { "commission.rules": [d("s")] }, blue: { "commission.rules": [d("b"), { rule_id: "own", institution_id: BLUE }] }, coral: { "commission.rules": [d("c")] } });
    expect((await w.q("commission.rules")).map((r: any) => r.rule_id)).toEqual(["s", "own"]);
  });

  it("the audit trail is one, newest first, a page at a time", async () => {
    const at = (t: string) => ({ occurred_at: t });
    const w = world({ shared: { "audit.search": [at("2026-12-03"), at("2026-12-01")] }, blue: { "audit.search": [at("2026-12-04")] }, coral: { "audit.search": [at("2026-12-02")] } });
    expect((await w.q("audit.search", { limit: 3 })).map((r: any) => r.occurred_at)).toEqual(["2026-12-04", "2026-12-03", "2026-12-02"]);
  });

  it("a document is found by its number in whichever copy has it", async () => {
    const no = new PortalApiError(404, "not_found", "Document not found.");
    const w = world({ blue: { "document.download": no }, coral: { "document.download": { url: "u" } } });
    expect(await w.q("document.download", { doc_id: "d" })).toEqual({ url: "u" });
    const broken = world({ blue: { "document.review": new PortalApiError(422, "invalid_field", "no") } });
    await expect(broken.c("document.review", { doc_id: "d" })).rejects.toThrow("blue: no");
  });

  it("shared lists carry the figures of every copy", async () => {
    expect(await world().q("doc_types.list")).toEqual([{ id: "s1", code: "licence", documents: 3 }]);
  });

  it("applications and new banks stay with the shared portal", async () => {
    const w = world();
    await w.q("access_requests.list"); await w.c("institution.provision", { request_id: "r" });
    expect(w.log).toEqual(["shared:access_requests.list", "shared:institution.provision"]);
  });

  it("traffic: counts add up; a channel paused in one copy only shows as behind", () => {
    const ch = (o: object) => ({ key: "k", total: 1, ok: 1, p95_ms: 10, hourly_total: [1, 0], applied_state: "paused", applied_version: 2, last_error_at: null, ...o });
    const [k] = traffic([{ channels: [ch({})] }, { channels: [ch({ total: 4, p95_ms: 90, hourly_total: [0, 4], applied_state: "enabled", applied_version: 1, last_error_at: "2026-12-01", last_error: "x" })] }]).channels;
    expect(k).toMatchObject({ total: 5, ok: 2, p95_ms: 90, hourly_total: [1, 4], applied_state: "enabled", applied_version: 1, last_error: "x" });
  });
});
