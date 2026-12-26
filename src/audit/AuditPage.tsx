/**
 * Audit log (both sites): what was done, by whom. Read from the server 100 entries at a time;
 * search, filters and sorting work on what has been read, and "Older entries" reads more.
 */
import { useEffect, useState } from "react";
import { apiFetch } from "../auth/client";
import { SITE } from "../site";
import List, { optionsFrom, type Column } from "../ui/List";
import Page, { Facts, useTab } from "../ui/Page";

type AdminEvent = { chain_pos: number; occurred_at: string; actor_type: string; action: string; resource_type: string;
  resource_id: string | null; reason: string | null; source_ip: string | null };
type PortalEvent = { id: string; occurred_at: string; actor_type: string; actor_email: string | null; actor_role: string | null;
  institution_name: string | null; action: string; resource_label: string | null; outcome: string; outcome_note: string | null };
type Source = "admin" | "portal";

const fmt = (iso: string) => new Date(iso).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "medium" });

async function fetchEvents(source: Source, before: string, prefix: string) {
  const qs = new URLSearchParams({ source, ...(before && { before }), ...(prefix && { action_prefix: prefix }) });
  const r = await apiFetch(`/api/audit?${qs}`);
  const b = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(b.error ?? `Request failed (${r.status})`);
  return b.events as (AdminEvent | PortalEvent)[];
}

type Health = { healthy: boolean; alerts: string[]; warnings?: string[]; at: string;
  outbox: { pending: number; dead: number; oldest_pending_s: number | null; last_dispatched_at: string | null } | null;
  chain: { ok: boolean; mode: string; checked: number; head_pos: number | null; head_hash: string | null; checked_at: string } | null };

function HealthTab() {
  const [h, setH] = useState<Health | null>(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    apiFetch("/api/audit?source=health").then(async (r) => {
      const b = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(b.error ?? `Health check failed (${r.status})`);
      setH(b.health as Health);
    }).catch((x) => setErr(x.message));
  }, []);
  if (err) return <section className="status warn" role="status"><p><strong>System health is unavailable.</strong> {err}</p></section>;
  if (!h) return <p className="muted" role="status">Checking…</p>;
  const warnings = h.warnings ?? [];
  // Red for a fault, amber for something due soon (a key or token within 14 days of its date).
  const tone = !h.healthy ? "danger" : warnings.length ? "warn" : "ok";
  return (
    <section className={`status ${tone}`} role={h.healthy ? "status" : "alert"}>
      {h.healthy
        ? <p><strong>Audit log verified.</strong> {h.chain ? `${h.chain.head_pos ?? 0} entries, last checked ${fmt(h.chain.checked_at)}.` : ""}
            {h.outbox ? ` Sync: ${h.outbox.pending} waiting, none failed.` : ""}</p>
        : <><p><strong>Needs attention.</strong></p><ul>{h.alerts.map((a) => <li key={a}>{a}</li>)}</ul></>}
      {warnings.length > 0 && <><p><strong>Due soon.</strong></p><ul>{warnings.map((w) => <li key={w}>{w}</li>)}</ul></>}
    </section>
  );
}

export default function AuditPage() {
  const tab = useTab("audit", SITE);
  return (
    <Page id="audit" tab={tab}>
      {tab === "health" ? <HealthTab /> : <Entries key={tab} source={tab === "portal" ? "portal" : "admin"} />}
    </Page>
  );
}

/** One shape for both logs. */
type Line = { id: string; at: string; action: string; about: string; who: string; outcome: string; bank: string; reason: string | null; facts: [string, string | null][] };
const line = (e: AdminEvent | PortalEvent): Line => ("chain_pos" in e
  ? { id: String(e.chain_pos), at: e.occurred_at, action: e.action, about: `${e.resource_type}${e.resource_id ? ` ${e.resource_id}` : ""}`, who: e.actor_type, outcome: "", bank: "", reason: e.reason,
      facts: [["Entry number", `#${e.chain_pos}`], ["Address", e.source_ip]] }
  : { id: e.id, at: e.occurred_at, action: e.action, about: e.resource_label ?? "", who: e.actor_email ?? e.actor_type, outcome: e.outcome, bank: e.institution_name ?? "", reason: e.outcome_note,
      facts: [["Role", e.actor_role], ["Bank", e.institution_name]] });
const area = (l: Line) => l.action.split(".")[0] ?? l.action;

function Entries({ source }: { source: Source }) {
  const [prefix, setPrefix] = useState("");
  const [events, setEvents] = useState<(AdminEvent | PortalEvent)[] | null>(null);
  const [error, setError] = useState("");
  const [more, setMore] = useState(true);
  const [busy, setBusy] = useState(false);
  const read = async (before: string, keep: (AdminEvent | PortalEvent)[]) => {
    setBusy(true);
    try { const e = await fetchEvents(source, before, prefix.trim()); setEvents([...keep, ...e]); setMore(e.length === 100); setError(""); }
    catch (x) { setError((x as Error).message); } finally { setBusy(false); }
  };
  // The newest entries once, when the tab opens; the rest when asked.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { void read("", []); }, []);
  const last = events?.at(-1);
  const lines = (events ?? []).map(line);
  const portal = source === "portal";
  const columns: Column<Line>[] = [
    { key: "action", label: "Action", sort: (l) => l.action, cell: (l) => <><strong>{l.action}</strong>{l.about && <span className="sub">{l.about}</span>}</> },
    { key: "who", label: "By", sort: (l) => l.who, cell: (l) => l.who },
    ...(portal ? [
      { key: "bank", label: "Bank", sort: (l: Line) => l.bank, cell: (l: Line) => l.bank || "—" },
      { key: "outcome", label: "Outcome", sort: (l: Line) => l.outcome, cell: (l: Line) => <span className={`pill ${l.outcome === "success" ? "ok" : /fail|reject|denied/.test(l.outcome) ? "danger" : ""}`}>{l.outcome}</span> },
    ] : []),
    { key: "at", label: "When", sort: (l) => l.at, cell: (l) => fmt(l.at) },
  ];
  return (
    <>
      {portal && (
        <form className="list-tools" onSubmit={(e) => { e.preventDefault(); void read("", []); }}>
          <label className="list-filter"><span>Read only actions starting with</span>
            <input value={prefix} placeholder="compliance." maxLength={64} style={{ border: 0, background: "none", width: 150, padding: "0 8px" }} onChange={(e) => setPrefix(e.target.value.toLowerCase())} /></label>
          <button className="ghost" type="submit" disabled={busy}>Read</button>
        </form>
      )}
      {error && <p className="err" role="alert">{error}</p>}
      {!events ? !error && <p className="muted" role="status">Loading…</p> : (
        <List id={`audit-${source}`} label="Audit entries" items={lines} rowKey={(l) => l.id} empty="No entries."
          search={(l) => [l.action, l.about, l.who, l.bank, l.reason].join(" ")} searchHint="Search what has been read"
          filters={[
            { key: "area", label: "Area", options: optionsFrom(lines, area), test: (l, v) => area(l) === v },
            { key: "who", label: "By", options: optionsFrom(lines, (l) => l.who), test: (l, v) => l.who === v },
            ...(portal ? [{ key: "bank", label: "Bank", options: optionsFrom(lines, (l) => l.bank), test: (l: Line, v: string) => l.bank === v },
              { key: "outcome", label: "Outcome", options: optionsFrom(lines, (l) => l.outcome), test: (l: Line, v: string) => l.outcome === v }] : []),
          ]}
          columns={columns}
          expand={(l) => <Facts rows={[["What it was about", l.about], ["Reason or note", l.reason ? `“${l.reason}”` : null], ...l.facts]} />} />
      )}
      {events && more && last && <div className="actions left" style={{ marginTop: 16 }}><button className="ghost" disabled={busy}
        onClick={() => read("chain_pos" in last ? String(last.chain_pos) : last.occurred_at, events)}>{busy ? "Reading…" : "Read older entries"}</button></div>}
    </>
  );
}
