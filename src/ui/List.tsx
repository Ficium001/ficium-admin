/**
 * Every list on the console: search, filters, sortable columns, pages, and rows that open.
 * A row either opens in place (expand) or leads to its own page (href), never both.
 * On a phone each row becomes a short card with its column names.
 */
import { Fragment, useId, useState, type MouseEvent, type ReactNode } from "react";
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, ChevronsUpDown, Search } from "lucide-react";
import { PAGE_SIZES, useList, type Filter, type Sort } from "./useList";

export type Column<T> = {
  key: string; label: string; cell: (row: T) => ReactNode;
  /** What to sort by. Without it the column can't be sorted. */
  sort?: (row: T) => string | number | null | undefined;
  num?: boolean;
};

type Props<T> = {
  id: string; label: string; items: readonly T[]; rowKey: (row: T) => string; columns: Column<T>[];
  search?: (row: T) => string; searchHint?: string; filters?: Filter<T>[]; initialSort?: Sort; pageSize?: number;
  expand?: (row: T, close: () => void) => ReactNode; href?: (row: T) => string;
  /** Buttons at the end of the row that work without opening it. */
  rowActions?: (row: T) => ReactNode;
  /** Rows open on arrival (a link to one record). */
  open?: string | null;
  empty: string; tone?: (row: T) => "warn" | "danger" | "muted" | undefined;
};

export default function List<T>(p: Props<T>) {
  const uid = useId();
  const l = useList(p.id, p.items, p);
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set(p.open ? [p.open] : []));
  const [seen, setSeen] = useState(p.open);
  if (p.open !== seen) { setSeen(p.open); if (p.open) setOpen(new Set(open).add(p.open)); }

  const toggle = (k: string) => setOpen((x) => { const n = new Set(x); if (!n.delete(k)) n.add(k); return n; });
  const close = (k: string) => setOpen((x) => { const n = new Set(x); n.delete(k); return n; });
  if (p.items.length === 0) return <p className="empty-box">{p.empty}</p>;

  const allOpen = l.shown.length > 0 && l.shown.every((r) => open.has(p.rowKey(r)));
  const span = p.columns.length + (p.rowActions ? 1 : 0);
  const sortable = p.columns.filter((c) => c.sort);
  // A click anywhere on the row opens it, except on something that has its own action or while selecting text.
  const onRow = (e: MouseEvent, r: T) => {
    if ((e.target as HTMLElement).closest("a, button, input, select, textarea, label, summary") || window.getSelection()?.toString()) return;
    if (p.expand) toggle(p.rowKey(r)); else if (p.href) window.location.hash = p.href(r).replace(/^#/, "");
  };

  return (
    <section className="list" aria-label={p.label}>
      <div className={`list-tools${p.search || p.filters?.length ? "" : " bare"}`}>
        {p.search && (
          <div className="list-search">
            <Search size={16} aria-hidden="true" />
            <label htmlFor={`${uid}q`} className="sr-only">Search {p.label.toLowerCase()}</label>
            <input id={`${uid}q`} type="search" value={l.state.q} onChange={(e) => l.search(e.target.value)} placeholder={p.searchHint ?? "Search"} maxLength={100} autoComplete="off" />
          </div>
        )}
        {(p.filters?.length || sortable.length > 0) && <div className="list-filters">
        {(p.filters ?? []).map((f) => (
          <label key={f.key} className={`list-filter${l.state.filters[f.key] ? " on" : ""}`}>
            <span>{f.label}</span>
            <select value={l.state.filters[f.key] ?? ""} onChange={(e) => l.filter(f.key, e.target.value)}>
              <option value="">All</option>
              {f.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          </label>
        ))}
        {sortable.length > 0 && (
          <label className="list-filter list-sort">
            <span>Sort</span>
            <select value={l.state.sort ? `${l.state.sort.key} ${l.state.sort.dir}` : ""} onChange={(e) => {
              const [key, dir] = e.target.value.split(" "); l.setSort(key ? { key, dir: dir as Sort["dir"] } : null); }}>
              <option value="">As listed</option>
              {sortable.flatMap((c) => [<option key={`${c.key}a`} value={`${c.key} asc`}>{c.label}, up</option>, <option key={`${c.key}d`} value={`${c.key} desc`}>{c.label}, down</option>])}
            </select>
          </label>
        )}
        </div>}
        {l.narrowed && <button type="button" className="link" onClick={l.clear}>Clear</button>}
        <span className="list-count" role="status">{l.narrowed ? `${l.rows.length} of ${p.items.length}` : p.items.length}</span>
        {p.expand && l.shown.length > 1 && (
          <button type="button" className="link" onClick={() => setOpen(allOpen ? new Set() : new Set(l.shown.map(p.rowKey)))}>{allOpen ? "Collapse all" : "Expand all"}</button>
        )}
      </div>

      {l.rows.length === 0 ? <p className="empty-box">Nothing matches. <button type="button" className="link" onClick={l.clear}>Clear the search and filters</button></p> : (
        <table className="rows">
          <caption className="sr-only">{p.label}</caption>
          <thead><tr>
            {p.columns.map((c) => {
              const s = l.state.sort?.key === c.key ? l.state.sort.dir : null;
              return (
                <th key={c.key} scope="col" className={c.num ? "num" : undefined} aria-sort={s ? (s === "asc" ? "ascending" : "descending") : undefined}>
                  {c.sort ? <button type="button" onClick={() => l.toggleSort(c.key)}>{c.label}
                    {s === "asc" ? <ArrowUp size={13} aria-hidden="true" /> : s === "desc" ? <ArrowDown size={13} aria-hidden="true" /> : <ChevronsUpDown size={13} className="idle" aria-hidden="true" />}</button> : c.label}
                </th>
              );
            })}
            {p.rowActions && <th scope="col"><span className="sr-only">Actions</span></th>}
          </tr></thead>
          <tbody>{l.shown.map((r) => {
            const k = p.rowKey(r), isOpen = open.has(k), panel = `${uid}${k}`;
            return (
              <Fragment key={k}>
                <tr className={[p.expand || p.href ? "opens" : "", isOpen ? "is-open" : "", p.tone?.(r) ?? ""].filter(Boolean).join(" ") || undefined} onClick={(e) => onRow(e, r)}>
                  {p.columns.map((c, n) => n === 0
                    ? <th key={c.key} scope="row">
                        {p.expand ? <button type="button" className="row-open" aria-expanded={isOpen} aria-controls={panel} onClick={() => toggle(k)}>
                            <ChevronRight size={16} className="chev" aria-hidden="true" /><span>{c.cell(r)}</span></button>
                          : p.href ? <a className="row-open" href={p.href(r)}><span>{c.cell(r)}</span></a> : c.cell(r)}
                      </th>
                    : <td key={c.key} data-label={c.label} className={c.num ? "num" : undefined}><div>{c.cell(r)}</div></td>)}
                  {p.rowActions && <td className="row-actions">{p.rowActions(r)}</td>}
                </tr>
                {p.expand && isOpen && <tr className="row-panel" id={panel}><td colSpan={span}>{p.expand(r, () => close(k))}</td></tr>}
              </Fragment>
            );
          })}</tbody>
        </table>
      )}

      {l.rows.length > PAGE_SIZES[0]! && (
        <div className="pager">
          <label className="list-filter"><span>Rows</span>
            <select value={l.state.size} onChange={(e) => l.setSize(Number(e.target.value))}>{PAGE_SIZES.map((n) => <option key={n}>{n}</option>)}</select></label>
          <span>{l.from + 1} to {l.from + l.shown.length} of {l.rows.length}</span>
          <button type="button" className="icon-btn" aria-label="Previous page" disabled={l.page === 1} onClick={() => l.setPage(l.page - 1)}><ChevronLeft size={18} aria-hidden="true" /></button>
          <button type="button" className="icon-btn" aria-label="Next page" disabled={l.page === l.pages} onClick={() => l.setPage(l.page + 1)}><ChevronRight size={18} aria-hidden="true" /></button>
        </div>
      )}
    </section>
  );
}

/** Filter options from the values present, in the order given or alphabetical. */
export const optionsFrom = <T,>(items: readonly T[], value: (r: T) => string | null | undefined, label: (v: string) => string = (v) => v) =>
  [...new Set(items.map(value).filter((v): v is string => !!v))].map((v) => ({ value: v, label: label(v) })).sort((a, b) => a.label.localeCompare(b.label));
