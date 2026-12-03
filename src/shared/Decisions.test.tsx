import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import Decisions from "./Decisions";

const items = [
  { id: "1", title: "Create ABSA (MAURITIUS)", outcome: "approved by prakash@ficium.net (asked by kj@ficium.net)",
    when: "2026-12-03T17:39:00Z", note: "approved", body: <table><tbody><tr><td>Administrator</td></tr></tbody></table> },
  { id: "2", title: "Create ABSA (MAURITIUS)", outcome: "cancelled (asked by kj@ficium.net)", note: "approved huh" },
];

describe("Decisions history", () => {
  it("shows one collapsed line per decision, with an Expand all control", () => {
    const h = renderToStaticMarkup(<Decisions items={items} empty="None yet." />);
    expect(h.match(/<details/g)).toHaveLength(2);
    expect(h).not.toMatch(/<details open/);
    expect(h).toContain("Expand all");
    expect(h).toMatch(/<summary><strong>Create ABSA \(MAURITIUS\)<\/strong>: approved by prakash@ficium.net/);
    expect(h).toContain("“approved huh”");          // details stay in the page, just folded
  });

  it("says so when there is nothing yet", () => {
    expect(renderToStaticMarkup(<Decisions items={[]} empty="None yet." />)).toContain("None yet.");
  });
});
