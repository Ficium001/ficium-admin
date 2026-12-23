import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { ApprovalsView } from "../approvals/ApprovalsPage";
import Decide, { type Approval } from "./Decide";

const noop = async () => undefined;
const ask = (o: Partial<Approval> = {}): Approval => ({ id: "1", area: "Banks", page: "institutions/list", title: "Approve ABSA", maker: "pj@ficium.net", mine: false, can: true,
  reason: "Contract signed on 20 December", created_at: "2026-12-20T10:00:00Z", approve: noop, reject: noop, withdraw: noop, ...o });
const text = (h: string) => h.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ");
const show = (a: Approval) => text(renderToStaticMarkup(<Decide a={a} onDone={() => undefined} />));

describe("Deciding a request", () => {
  it("a different admin can approve, and needs a note to reject", () => {
    const html = renderToStaticMarkup(<Decide a={ask({ approveLabel: "Approve and apply" })} onDone={() => undefined} />);
    expect(text(html)).toContain("Contract signed on 20 December");
    expect(text(html)).toContain("Approve and apply");
    expect(html).toMatch(/disabled=""[^>]*>Reject/);
    expect(text(html)).not.toContain("Withdraw");
  });
  it("whoever asked can only withdraw: never approve their own request", () => {
    const t = show(ask({ mine: true }));
    expect(t).toContain("Withdraw request"); expect(t).toContain("someone else must approve it");
    expect(t).not.toMatch(/ Approve |Reject/);
  });
  it("without the right to approve there is nothing to press, and it says why", () => {
    const t = show(ask({ can: false, blocked: "This is about you, so someone else must decide." }));
    expect(t).toContain("This is about you"); expect(t).not.toMatch(/ Approve |Reject|Withdraw/);
  });
});

describe("Approvals", () => {
  it("lists every module's requests with who can decide, and names a queue that failed", () => {
    const t = text(renderToStaticMarkup(<ApprovalsView items={[ask(), ask({ id: "2", area: "Team", title: "Invite Ada", mine: true })]} failed={["Commission"]} onDone={() => undefined} />));
    expect(t).toMatch(/Approve ABSA Banks pj@ficium\.net .* You can decide/);
    expect(t).toMatch(/Invite Ada Team You .* You asked/);
    expect(t).toContain("requests may be missing: Commission");
  });
  it("says so when nothing waits", () => {
    expect(text(renderToStaticMarkup(<ApprovalsView items={[]} onDone={() => undefined} />))).toContain("Nothing is waiting for a second admin.");
  });
});
