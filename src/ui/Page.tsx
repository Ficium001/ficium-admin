/**
 * A page: its title, one line on what it is for, its main action and its tabs. The words and the
 * tabs come from src/nav.ts, so the menu, the search and the page always agree.
 */
import type { ReactNode } from "react";
import { ChevronDown, ChevronLeft } from "lucide-react";
import { pageInfo } from "../nav";
import { useParts } from "./route";

/** The open tab of a page: the one in the address, else the first. */
export function useTab(id: string, fallback?: string): string {
  const parts = useParts();
  const tabs = pageInfo(id)?.tabs ?? [];
  const asked = parts[0] === id ? parts[1] : undefined;
  return tabs.find((t) => t.key === asked)?.key ?? fallback ?? tabs[0]?.key ?? "";
}

export default function Page({ id, tab, within, title, about, counts, actions, back, children }: {
  id: string; tab?: string; title?: ReactNode; about?: ReactNode; counts?: Record<string, number | undefined>;
  actions?: ReactNode; back?: { href: string; label: string }; children: ReactNode;
  /** What the tabs keep at the end of their address, such as the country being looked at. */
  within?: string;
}) {
  const info = pageInfo(id);
  const tabs = back ? [] : info?.tabs ?? [];
  return (
    <div className="page">
      {back && <a className="back" href={back.href}><ChevronLeft size={16} aria-hidden="true" />{back.label}</a>}
      <header className="page-top">
        <div>
          <h1>{title ?? info?.label}</h1>
          {(about ?? (back ? null : info?.about)) && <p className="page-about">{about ?? info?.about}</p>}
        </div>
        {actions && <div className="page-actions">{actions}</div>}
      </header>
      {tabs.length > 1 && <Tabs label={`${info!.label} sections`} current={tab ?? tabs[0]!.key} tabs={tabs.map((t) => ({ ...t, href: `#${id}/${t.key}${within ? `/${within}` : ""}`, count: counts?.[t.key] }))} />}
      {children}
    </div>
  );
}

export function Tabs({ label, tabs, current }: { label: string; current: string; tabs: { key: string; label: string; href: string; count?: number }[] }) {
  return (
    <nav className="tabs" aria-label={label}>
      {tabs.map((t) => <a key={t.key} href={t.href} aria-current={t.key === current ? "page" : undefined}>{t.label}{t.count ? <span className="count">{t.count}</span> : null}</a>)}
    </nav>
  );
}

/** Loading and failure look the same on every page, and keep its title in place. */
export function Pending({ id, error, back, retry }: { id: string; error?: string; back?: { href: string; label: string }; retry?: () => void }) {
  return (
    <Page id={id} back={back}>
      {error ? <div className="status danger" role="alert"><p><strong>This page could not be loaded.</strong> {error}</p>
          {retry && <div className="actions left"><button type="button" className="ghost" onClick={retry}>Try again</button></div>}</div>
        : <div className="skeleton" role="status"><span className="sr-only">Loading…</span><i /><i /><i /><i /></div>}
    </Page>
  );
}

/** A block that folds away. Open by default unless told otherwise. */
export function Fold({ title, note, open = true, children }: { title: ReactNode; note?: ReactNode; open?: boolean; children: ReactNode }) {
  return (
    <details className="fold" open={open}>
      <summary><ChevronDown size={16} className="chev" aria-hidden="true" /><h2>{title}</h2>{note && <span className="fold-note">{note}</span>}</summary>
      <div className="fold-body">{children}</div>
    </details>
  );
}

/** Label and value pairs. */
export function Facts({ rows }: { rows: [string, ReactNode][] }) {
  return <dl className="facts">{rows.filter(([, v]) => v !== null && v !== undefined && v !== "").map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>;
}

/** Where a change waits for a second admin: everything is decided in Approvals. */
export function WaitingNote({ id, children = "A change is waiting for a second admin." }: { id?: string; children?: ReactNode }) {
  return <p className="waiting-note" role="note">{children} <a href={id ? `#approvals/${id}` : "#approvals"}>Open in Approvals</a></p>;
}
