import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import List from "./List";
import { applyList, compare, type ListState } from "./useList";

type Row = { id: string; name: string; n: number | null; kind: string };
const rows: Row[] = [{ id: "a", name: "Item 10", n: 5, kind: "x" }, { id: "b", name: "Item 9", n: null, kind: "y" }, { id: "c", name: "item 2", n: 1, kind: "x" }];
const columns = [{ key: "name", label: "Name", sort: (r: Row) => r.name, cell: (r: Row) => r.name }, { key: "n", label: "Count", num: true, sort: (r: Row) => r.n, cell: (r: Row) => r.n ?? "—" }];
const filters = [{ key: "kind", label: "Kind", options: [{ value: "x", label: "X" }], test: (r: Row, v: string) => r.kind === v }];
const state = (o: Partial<ListState>): ListState => ({ q: "", filters: {}, sort: null, page: 1, size: 25, ...o });
const ids = (o: Partial<ListState>) => applyList(rows, state(o), { columns, filters, search: (r) => r.name }).map((r) => r.id).join("");
const base = { label: "Things", items: rows, rowKey: (r: Row) => r.id, columns, empty: "Nothing yet." };
const text = (h: string) => h.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

describe("Lists", () => {
  it("searches every word, filters, and sorts numbers as numbers with blanks last either way", () => {
    expect(ids({ q: "item 9" })).toBe("b");
    expect(ids({ filters: { kind: "x" } })).toBe("ac");
    expect(ids({ filters: { kind: "" } })).toBe("abc");
    expect(ids({ sort: { key: "name", dir: "asc" } })).toBe("cba");
    expect(ids({ sort: { key: "n", dir: "asc" } })).toBe("cab");
    expect(ids({ sort: { key: "n", dir: "desc" } })).toBe("acb");
    expect(compare(null, undefined, "asc")).toBe(0);
  });

  it("keeps a row's details closed until opened, and links rows that have a page", () => {
    const shut = renderToStaticMarkup(<List id="t1" {...base} expand={(r) => <p>Details of {r.id}</p>} />);
    expect(shut).not.toContain("Details of"); expect(shut).toContain("Expand all");
    expect(shut.match(/aria-expanded="false"/g)).toHaveLength(3);
    expect(renderToStaticMarkup(<List id="t2" {...base} open="b" expand={(r) => <p>Details of {r.id}</p>} />)).toContain("Details of b");
    expect(renderToStaticMarkup(<List id="t3" {...base} href={(r) => `#x/${r.id}`} />)).toContain('href="#x/a"');
  });

  it("shows a page at a time, and says so when there is nothing", () => {
    const many = Array.from({ length: 30 }, (_, i) => ({ id: String(i), name: `Row ${i}`, n: i, kind: "x" }));
    expect(text(renderToStaticMarkup(<List id="t4" {...base} items={many} />))).toContain("1 to 25 of 30");
    expect(text(renderToStaticMarkup(<List id="t5" {...base} items={[]} />))).toContain("Nothing yet.");
  });
});
