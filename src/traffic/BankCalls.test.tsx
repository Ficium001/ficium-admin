import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { BankCall, BankTraffic } from "../../api/_lib/api-traffic";
import { pageInfo } from "../nav";
import { Banks, Calls, bankHealth } from "./BankCalls";

const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
const bank = (o: Partial<BankTraffic> = {}): BankTraffic => ({
  institution_id: "33333333-3333-4333-8333-333333333333", name: "ZZ Bank", calls: 200, failed: 50, keys: 2, last_used_at: "2026-12-24T06:00:00Z",
  failing_since: null, endpoints: 1, not_answering: 0, not_delivered: 0, ...o,
});
const call = (o: Partial<BankCall> = {}): BankCall => ({
  id: 7, at: "2026-12-24T06:00:00Z", bank: "ZZ Bank", title: "Place a bid", method: "POST", path: "/v1/bids", status: 403, duration_ms: 12, request_id: "r-7", error: "missing_scope",
  message: "This API key does not have the scope bids:write.", means: "The key does not have this permission.", fix: "Compare `detail` with the key.", key_label: "LOS", key_prefix: "fic_live_ab12cd34", client_ip: "102.1.2.3", ...o,
});

describe("API traffic by bank", () => {
  it("is on the portal's site only", () => {
    expect(pageInfo("traffic", "portal")!.tabs!.map((t) => t.key)).toEqual(["in", "out", "banks", "history"]);
    expect(pageInfo("traffic", "app")!.tabs!.map((t) => t.key)).toEqual(["in", "out", "history"]);
  });
  it("says how each bank is doing, the worst first in the reading", () => {
    expect(bankHealth(bank()).text).toBe("Working");
    expect(bankHealth(bank({ calls: 0 })).text).toBe("No calls");
    expect(bankHealth(bank({ not_delivered: 3 })).text).toBe("Events not delivered");
    expect(bankHealth(bank({ not_delivered: 3, not_answering: 1 })).text).toBe("Webhook not answering");
    expect(bankHealth(bank({ failing_since: "2026-12-24T06:00:00Z", not_answering: 1 })).pill).toBe("danger");
    expect(text(renderToStaticMarkup(<Banks banks={[bank()]} />))).toMatch(/ZZ Bank .*Working .*200 .*50 \(25\.0%\)/);
  });
  it("explains a call as the bank reads it", () => {
    const t = text(renderToStaticMarkup(<Calls calls={[call()]} empty="" />));
    for (const s of ["Place a bid", "403 missing_scope", "does not have this permission. This API key does not have the scope", "Compare detail with the key.", "POST /v1/bids", "LOS (fic_live_ab12cd34…)", "r-7"]) expect(t).toContain(s);
    expect(text(renderToStaticMarkup(<Calls calls={[]} empty="No bank made a call with this id." />))).toContain("No bank made a call");
  });
});
