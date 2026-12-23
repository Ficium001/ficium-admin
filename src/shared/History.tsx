/** What was decided or changed, newest first: search it, filter it, open a line for the reason and the details. */
import { type ReactNode } from "react";
import List, { optionsFrom } from "../ui/List";
import { when } from "./Decide";

export type Entry = {
  id: string; title: string;
  /** approved, rejected, withdrawn, expired, cancelled; or what was done, for a change that needed nobody. */
  outcome: string; by?: string | null; asked?: string | null; when?: string | null;
  reason?: string | null; note?: string | null; body?: ReactNode;
};

const TONE: Record<string, string> = { approved: "ok", rejected: "danger", expired: "warn" };
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export default function History({ id, items, label = "History", empty = "Nothing yet. Every request and decision is kept, with who made it and why." }: {
  id: string; items: Entry[]; label?: string; empty?: string;
}) {
  return (
    <List id={id} label={label} items={items} rowKey={(e) => e.id} empty={empty}
      search={(e) => [e.title, e.outcome, e.by, e.asked, e.reason, e.note].join(" ")} searchHint="Search by name, person or reason"
      initialSort={{ key: "when", dir: "desc" }}
      filters={[
        { key: "outcome", label: "Outcome", options: optionsFrom(items, (e) => e.outcome, cap), test: (e, v) => e.outcome === v },
        { key: "by", label: "By", options: optionsFrom(items, (e) => e.by), test: (e, v) => e.by === v },
      ]}
      columns={[
        { key: "title", label: "Change", sort: (e) => e.title, cell: (e) => <strong>{e.title}</strong> },
        { key: "outcome", label: "Outcome", sort: (e) => e.outcome, cell: (e) => <span className={`pill ${TONE[e.outcome] ?? ""}`}>{cap(e.outcome)}</span> },
        { key: "by", label: "By", sort: (e) => e.by, cell: (e) => e.by ?? "—" },
        { key: "asked", label: "Asked by", sort: (e) => e.asked, cell: (e) => e.asked ?? "—" },
        { key: "when", label: "When", sort: (e) => e.when, cell: (e) => when(e.when) },
      ]}
      expand={(e) => <div className="stack">
        {e.reason && <p><span className="muted">Reason:</span> “{e.reason}”</p>}
        {e.note && <p><span className="muted">Decision note:</span> “{e.note}”</p>}
        {e.body}
        {!e.reason && !e.note && !e.body && <p className="muted">No more was recorded.</p>}
      </div>} />
  );
}
