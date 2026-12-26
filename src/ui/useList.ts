/**
 * The state behind every list: search, filters, sort, page and which rows are open.
 * Remembered per list while the site is open, so coming back from a record finds the list as it was left.
 */
import { useMemo, useState } from "react";

export type Filter<T> = { key: string; label: string; options: { value: string; label: string }[]; test: (row: T, value: string) => boolean };
export type Sort = { key: string; dir: "asc" | "desc" };
type Sortable<T> = { key: string; sort?: (row: T) => string | number | null | undefined };
export type ListState = { q: string; filters: Record<string, string>; sort: Sort | null; page: number; size: number };

export const PAGE_SIZES = [10, 25, 50, 100];
const memory = new Map<string, ListState>();

/** Empty values last whichever way the column is sorted; text compared as people read it ("9" before "10"). */
export function compare(a: string | number | null | undefined, b: string | number | null | undefined, dir: Sort["dir"]): number {
  const none = (v: unknown) => v === null || v === undefined || v === "";
  if (none(a) || none(b)) return none(a) === none(b) ? 0 : none(a) ? 1 : -1;
  const n = typeof a === "number" && typeof b === "number" ? a - b : String(a).localeCompare(String(b), "en", { numeric: true, sensitivity: "base" });
  return dir === "asc" ? n : -n;
}

export function applyList<T>(items: readonly T[], s: ListState, o: {
  search?: (row: T) => string; filters?: Filter<T>[]; columns: Sortable<T>[];
}): T[] {
  const words = s.q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const on = (o.filters ?? []).filter((f) => s.filters[f.key]);
  let out = items.filter((r) => {
    if (words.length && o.search) { const t = o.search(r).toLowerCase(); if (!words.every((w) => t.includes(w))) return false; }
    return on.every((f) => f.test(r, s.filters[f.key]!));
  });
  const by = s.sort && o.columns.find((c) => c.key === s.sort!.key)?.sort;
  if (by) out = [...out].sort((x, y) => compare(by(x), by(y), s.sort!.dir));
  return out;
}

export function useList<T>(id: string, items: readonly T[], o: {
  search?: (row: T) => string; filters?: Filter<T>[]; columns: Sortable<T>[]; initialSort?: Sort; pageSize?: number;
}) {
  const [s, setS] = useState<ListState>(() => memory.get(id)
    ?? { q: "", filters: {}, sort: o.initialSort ?? null, page: 1, size: o.pageSize ?? 25 });
  const set = (patch: Partial<ListState>) => setS((x) => { const n = { ...x, page: 1, ...patch }; memory.set(id, n); return n; });

  const { columns, filters, search } = o;
  const rows = useMemo(() => applyList(items, s, { columns, filters, search }), [items, s, columns, filters, search]);
  const pages = Math.max(1, Math.ceil(rows.length / s.size));
  const page = Math.min(s.page, pages);
  const from = (page - 1) * s.size;
  return {
    state: s, rows, pages, page, from, shown: rows.slice(from, from + s.size),
    narrowed: s.q.trim() !== "" || Object.values(s.filters).some(Boolean),
    search: (q: string) => set({ q }),
    filter: (key: string, value: string) => set({ filters: { ...s.filters, [key]: value } }),
    clear: () => set({ q: "", filters: {} }),
    toggleSort: (key: string) => set({ sort: s.sort?.key !== key ? { key, dir: "asc" } : { key, dir: s.sort.dir === "asc" ? "desc" : "asc" } }),
    setSort: (sort: Sort | null) => set({ sort }),
    setPage: (p: number) => set({ page: p }),
    setSize: (size: number) => set({ size }),
  };
}
