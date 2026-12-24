import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import ClientData, { trouble } from "./ClientData";
import { describe as say } from "./describe";
import type { ChangeRequest, Institution } from "./api";

const connector = { name: "core-db-1", version: "1.0.0", database: "Oracle 19.0", last_seen_at: "2026-12-24T08:00:00Z", online: true, waiting: 0, refused: 0, problem: null };
const bank = (deployment_model: Institution["deployment_model"], over: object | null = {}) =>
  ({ institution_id: "b1", name: "ABSA", deployment_model, connector: over && { ...connector, ...over } }) as Institution;
const shows = (i: Institution) => renderToStaticMarkup(<ClientData inst={i} />).replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ").trim();

describe("where a bank's client data is", () => {
  it("is with Ficium, with nothing to watch", () => {
    for (const i of [bank("saas", null), bank(undefined, null)]) { expect(shows(i)).toBe("With Ficium"); expect(trouble(i)).toBeNull(); }
  });

  it.each<[string, object, string | null, string]>([
    ["well", {}, null, "Oracle 19.0, connector 1.0.0, last heard"],
    ["not connected yet", { name: null, version: null, database: null, last_seen_at: null, online: false }, "Database not connected", "It can't bid before that"],
    ["silent", { online: false, waiting: 4 }, "Database not reachable", "4 on the way to it"],
    ["refusing", { refused: 2, problem: "not_known_here" }, "Database refuses data", "2 could not be stored there: its connector is too old"],
  ])("is on-premise and %s", (_, over, wrong, words) => {
    const i = bank("on_prem", over);
    expect(trouble(i)).toBe(wrong);
    expect(shows(i)).toContain(wrong ?? "Connected");
    expect(shows(i)).toContain(words);
  });

  it("a request says it in one line", () => {
    const r = (deployment_model: string) => say({ op: "institution.set_deployment", target_label: "ABSA: on-premise", args: { deployment_model } } as unknown as ChangeRequest);
    expect(r("on_prem")).toBe("ABSA keeps its client data in its own database");
    expect(r("saas")).toBe("ABSA keeps its client data with Ficium");
  });
});
