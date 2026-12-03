/**
 * The "Decisions" history on four-eyes pages: one line per decision, collapsed by
 * default; open one to see the reason and what changed. "Expand all" / "Collapse
 * all" for reading the whole history. Native <details>, so keyboard and screen
 * readers work without extra code.
 */
import { useState, type ReactNode } from "react";

export type Decision = {
  id: string;
  title: ReactNode;        // what was decided, e.g. "Create ABSA (MAURITIUS)"
  outcome: string;         // e.g. "approved by prakash@… (asked by kishan@…)"
  when?: string | null;    // ISO time of the decision
  note?: string | null;    // the decision note, else the request's reason
  body?: ReactNode;        // e.g. the change table
};

const fmt = (iso: string) => new Date(iso).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" });

export default function Decisions({ items, empty }: { items: Decision[]; empty: string }) {
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  if (items.length === 0) return <p className="muted">{empty}</p>;
  const all = open.size === items.length;
  const toggle = (id: string, isOpen: boolean) => setOpen((prev) => {
    if (prev.has(id) === isOpen) return prev;
    const next = new Set(prev);
    if (isOpen) next.add(id); else next.delete(id);
    return next;
  });
  return (
    <>
      <div className="actions left decisions-tools">
        <button type="button" className="ghost" onClick={() => setOpen(all ? new Set() : new Set(items.map((d) => d.id)))}>
          {all ? "Collapse all" : "Expand all"}
        </button>
      </div>
      <ol className="decisions">
        {items.map((d) => (
          <li key={d.id}>
            <details open={open.has(d.id)} onToggle={(e) => toggle(d.id, (e.currentTarget as HTMLDetailsElement).open)}>
              <summary>
                <strong>{d.title}</strong>: {d.outcome}
                {d.when && <> · <time dateTime={d.when}>{fmt(d.when)}</time></>}
              </summary>
              <div className="decision-body">
                {d.note && <p className="reason">“{d.note}”</p>}
                {d.body}
              </div>
            </details>
          </li>
        ))}
      </ol>
    </>
  );
}
