import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { loosens, type Request, type Setting, type State } from "../settings/api";
import { ClientInformation, Summary } from "./ClientInformationPage";

const item = (f: string, label: string, value: string): Setting => ({
  key: `client_info.${f}`, value, type: "string", label, group: "Client information", unit: null, min: null, max: null,
  safer: "first", choices: ["accepted", "bid", "posted"], description: "", version: 1, updated_at: "2026-12-22T10:00:00Z", updated_by: null,
});
const text = (h: string) => h.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ");

describe("Client information", () => {
  it("needs a second admin only to show something earlier", () => {
    const s = item("phone", "Phone", "bid");
    expect([loosens(s, "accepted"), loosens(s, "bid"), loosens(s, "posted")]).toEqual([false, false, true]);
  });

  it("says what banks see at each moment", () => {
    const t = text(renderToStaticMarkup(<Summary items={[item("full_name", "Name", "posted"), item("phone", "Phone", "bid"), item("document_number", "ID number", "accepted")]} />));
    expect(t).toContain("every bank sees the client's name.");
    expect(t).toContain("that bank can also get the phone, if the client chose to share early.");
    expect(text(renderToStaticMarkup(<Summary items={[item("phone", "Phone", "accepted")]} />))).toMatch(/anonymous\..*nothing more\./);
  });

  it("lists the items in a fixed order and shows a pending change in plain words", () => {
    const req: Request = { id: "1", key: "client_info.full_name", new_value: "posted", reason: "Banks want to know the client", status: "pending",
      maker: "kj@ficium.net", checker: null, decision_note: null, created_at: "2026-12-22T10:00:00Z", expires_at: "2026-12-25T10:00:00Z", decided_at: null, version: 1, mine: false };
    const state: State = { actor: "pj@ficium.net", can: { change: true, approve: true }, history: [], requests: [req],
      settings: [item("phone", "Phone", "bid"), item("full_name", "Name", "bid")] };
    const t = text(renderToStaticMarkup(<ClientInformation state={state} onState={() => undefined} tab="items" initiallyOpen="client_info.full_name" />));
    expect(t.indexOf("Name Once the bank has bid")).toBeLessThan(t.indexOf("Phone Once the bank has bid"));
    expect(t.indexOf("Name Once the bank has bid")).toBeGreaterThan(-1);
    expect(t).toContain("kj@ficium.net asked to change this to “As soon as it is posted”");
    expect(t).toContain("It stays “Once the bank has bid” until a second admin approves.");
  });
});
