import { useEffect, useRef, useState, type ReactNode } from "react";
import { ChevronDown, LogOut, Menu, PanelLeft, Search, X } from "lucide-react";
import { findPages, locate, type Group } from "./nav";
import { claims, logout } from "./auth/client";
import { SITE } from "./site";
import { go } from "./ui/route";
import Icon from "./ui/icons";
import { Mark } from "./ui/Mark";
import { usePendingCount } from "./approvals/count";

const read = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };
const write = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* private window: not remembered */ } };

/** The frame around every page: the menu, the path at the top, search and the account. */
export default function Shell({ nav, current, children, email = claims()?.email }: { nav: Group[]; current: string; children: ReactNode; email?: string }) {
  const [drawer, setDrawer] = useState(false);
  const [slim, setSlim] = useState(() => read("rail") === "slim");
  const [finding, setFinding] = useState(false);
  const here = locate(current, nav);
  const main = useRef<HTMLElement>(null);

  useEffect(() => { setDrawer(false); main.current?.scrollTo?.(0, 0); window.scrollTo(0, 0); }, [current]);
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); setFinding(true); }
      if (e.key === "Escape") setDrawer(false);
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, []);

  return (
    <div className={`app${slim ? " slim" : ""}${drawer ? " drawer" : ""}`}>
      <button type="button" className="skip" onClick={() => main.current?.focus()}>Skip to the page</button>
      <aside className="rail">
        <div className="rail-head">
          <a href="#home" className="brand"><Mark /><span><b>Ficium</b><small>{SITE === "portal" ? "Portal admin" : "App admin"}</small></span></a>
          <button type="button" className="icon-btn only-phone" aria-label="Close menu" onClick={() => setDrawer(false)}><X size={20} aria-hidden="true" /></button>
        </div>
        <Menubar nav={nav} current={current} slim={slim && !drawer} />
        <div className="rail-foot">
          {email && <span className="rail-email" title={email}>{email}</span>}
          <button type="button" className="rail-out" onClick={() => logout()} title="Sign out"><LogOut size={17} aria-hidden="true" /><span>Sign out</span></button>
        </div>
      </aside>
      <button type="button" className="scrim" aria-label="Close menu" tabIndex={-1} onClick={() => setDrawer(false)} />
      <div className="stage">
        <header className="bar">
          <button type="button" className="icon-btn only-phone" aria-label="Open menu" aria-expanded={drawer} onClick={() => setDrawer(true)}><Menu size={20} aria-hidden="true" /></button>
          <button type="button" className="icon-btn only-wide" aria-label={slim ? "Widen the menu" : "Narrow the menu"} aria-pressed={slim}
            onClick={() => { write("rail", slim ? "wide" : "slim"); setSlim(!slim); }}><PanelLeft size={18} aria-hidden="true" /></button>
          <p className="path">{here?.group && <span>{here.group}</span>}<b>{here?.label}</b></p>
          <button type="button" className="find" onClick={() => setFinding(true)}><Search size={16} aria-hidden="true" /><span>Find a page</span><kbd>Ctrl K</kbd></button>
        </header>
        <main id="main" ref={main} tabIndex={-1}>{children}</main>
      </div>
      {finding && <Finder nav={nav} onClose={() => setFinding(false)} />}
    </div>
  );
}

/** Modules fold; which ones are folded is remembered. The module holding the current page is always open. */
export function Menubar({ nav, current, slim = false }: { nav: Group[]; current: string; slim?: boolean }) {
  const [shut, setShut] = useState<ReadonlySet<string>>(() => new Set((read("rail-shut") ?? "").split("|").filter(Boolean)));
  const pending = usePendingCount();
  const toggle = (g: string) => setShut((s) => { const n = new Set(s); if (!n.delete(g)) n.add(g); write("rail-shut", [...n].join("|")); return n; });
  return (
    <nav className="menu" aria-label="Admin sections">
      {nav.map((g) => {
        const id = `nav-${g.label.toLowerCase().replace(/\W+/g, "-") || "start"}`;
        const open = slim || !g.label || !shut.has(g.label) || g.items.some((i) => i.key === current);
        return (
          <div key={g.label} className="menu-group">
            {g.label && <button type="button" className="menu-head" aria-expanded={open} aria-controls={id} onClick={() => toggle(g.label)}>{g.label}<ChevronDown size={14} className="chev" aria-hidden="true" /></button>}
            <ul id={id} hidden={!open}>
              {g.items.map((i) => (
                <li key={i.key}><a href={`#${i.key}`} title={slim ? i.label : undefined} aria-current={current === i.key ? "page" : undefined}>
                  <Icon name={i.icon} /><span>{i.label}</span>{i.key === "approvals" && pending ? <em className="count">{pending}</em> : null}</a></li>
              ))}
            </ul>
          </div>
        );
      })}
    </nav>
  );
}

/** Ctrl K: type a few letters of a page, a tab or what it is about. */
function Finder({ nav, onClose }: { nav: Group[]; onClose: () => void }) {
  const [q, setQ] = useState("");
  const [at, setAt] = useState(0);
  const box = useRef<HTMLDialogElement>(null);
  useEffect(() => { box.current?.showModal(); }, []);
  const hits = findPages(q, nav).slice(0, q.trim() ? 12 : 40);
  const pick = (href?: string) => { if (href) { go(href.slice(1)); onClose(); } };
  return (
    <dialog ref={box} className="finder" aria-label="Find a page" onClose={onClose} onClick={(e) => { if (e.target === box.current) onClose(); }}>
      <div className="finder-in"><Search size={18} aria-hidden="true" />
        <input autoFocus role="combobox" aria-expanded="true" aria-controls="finder-hits" aria-activedescendant={hits[at] ? `hit-${at}` : undefined} aria-label="Find a page"
          placeholder="Find a page, e.g. statements" value={q} autoComplete="off"
          onChange={(e) => { setQ(e.target.value); setAt(0); }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") { e.preventDefault(); setAt(Math.min(at + 1, hits.length - 1)); }
            if (e.key === "ArrowUp") { e.preventDefault(); setAt(Math.max(at - 1, 0)); }
            if (e.key === "Enter") { e.preventDefault(); pick(hits[at]?.href); }
          }} />
        <button type="button" className="icon-btn" aria-label="Close" onClick={onClose}><X size={18} aria-hidden="true" /></button>
      </div>
      <ul id="finder-hits" role="listbox" aria-label="Pages">
        {hits.map((h, n) => (
          <li key={h.href} id={`hit-${n}`} role="option" aria-selected={n === at} ref={n === at ? (el) => el?.scrollIntoView?.({ block: "nearest" }) : undefined}
            onMouseMove={() => at !== n && setAt(n)} onClick={() => pick(h.href)}><Icon name={h.icon} /><span>{h.label}</span><small>{h.under}</small></li>
        ))}
        {hits.length === 0 && <li className="none">No page matches “{q}”.</li>}
      </ul>
    </dialog>
  );
}
