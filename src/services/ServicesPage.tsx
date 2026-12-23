/**
 * Services (both sites): every service this site depends on, whether it is answering right now,
 * and a Test button for each.
 *
 * The API traffic page shows what flowed in the last 24 hours. This page answers the other half:
 * is it up now, including a service nobody has called today. Each test is fixed on the server and
 * read-only, so it can be run at any time; the page sends a service's name, never an address.
 */
import { useEffect, useState } from "react";
import List, { optionsFrom } from "../ui/List";
import Page, { Facts, Pending, useTab } from "../ui/Page";
import { load, test, type Loaded, type Result, type Service, type Status } from "./api";

const fmtTime = (iso: string) => new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
const millis = (n: number | null) => (n == null ? "—" : n >= 1000 ? `${(n / 1000).toFixed(1)} s` : `${n} ms`);

const STATUS: Record<Status, { text: string; pill: "" | "ok" | "warn" | "danger" }> = {
  up: { text: "Running", pill: "ok" },
  slow: { text: "Slow", pill: "warn" },
  attention: { text: "Needs attention", pill: "warn" },
  down: { text: "Broken", pill: "danger" },
  not_configured: { text: "Not set up", pill: "warn" },
  unknown: { text: "Unknown", pill: "" },
};

/** One line for the top of the page: worst first. */
export function summary(results: Result[]): { text: string; pill: "" | "ok" | "warn" | "danger" } {
  const down = results.filter((r) => r.status === "down").length;
  const warn = results.filter((r) => r.status === "slow" || r.status === "attention" || r.status === "not_configured").length;
  if (down) return { text: `${down} service${down === 1 ? " is" : "s are"} broken`, pill: "danger" };
  if (warn) return { text: `${warn} service${warn === 1 ? " needs" : "s need"} attention`, pill: "warn" };
  if (results.length && results.every((r) => r.status === "up")) return { text: "Everything is running", pill: "ok" };
  return { text: "Some services could not be judged", pill: "" };
}

export default function ServicesPage() {
  const [state, setState] = useState<Loaded | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<string | null>(null);

  const refresh = async () => {
    setBusy("all");
    try { setState(await load()); setError(""); } catch (e) { setError((e as Error).message); } finally { setBusy(null); }
  };
  useEffect(() => { void refresh(); }, []);

  if (!state) return <Pending id="services" error={error} retry={refresh} />;

  const onTest = async (key: string) => {
    setBusy(key);
    try {
      const fresh = await test(key);
      const one = fresh.results[0];
      if (one) setState({ ...state, results: state.results.map((r) => (r.key === key ? one : r)) });
      setError("");
    } catch (e) { setError((e as Error).message); } finally { setBusy(null); }
  };
  return <ServicesView state={state} busy={busy} error={error} onTest={onTest} onTestAll={refresh} />;
}

/** Deploy rows (latest build per project) have their own tab, apart from the live tests. */
const isDeploy = (key: string) => key.startsWith("deploy_");
/** Only ever a link the server allowed (GitHub or Railway, https); checked again here. */
const safeLink = (u: string | undefined) => (u && /^https:\/\/(github\.com|railway\.com|railway\.app)\//.test(u) ? u : undefined);

/** A deploy is not "running": it went live or it failed. */
const DEPLOY_TEXT: Partial<Record<Status, string>> = { up: "Deployed", down: "Failed" };
/** Worst first when sorted by status. */
const RANK: Record<Status, number> = { down: 0, attention: 1, not_configured: 2, slow: 3, unknown: 4, up: 5 };

/** The page for a loaded state. No data access of its own, so it can be rendered and checked directly. */
export function ServicesView({ state, busy, error, onTest, onTestAll, tab: asked }: {
  state: Loaded; busy: string | null; error: string; tab?: string;
  onTest: (key: string) => void; onTestAll: () => void;
}) {
  const here = useTab("services");
  const tab = asked ?? here;
  const results = new Map(state.results.map((r) => [r.key, r]));
  const deploys = tab === "deploys";
  const list = state.services.filter((s) => isDeploy(s.key) === deploys);
  const top = summary(state.results);
  const status = (s: Service) => results.get(s.key)?.status ?? "unknown";
  const word = (s: Service) => { const st = status(s); return { ...STATUS[st], ...(deploys && DEPLOY_TEXT[st] ? { text: DEPLOY_TEXT[st]! } : {}) }; };
  const words = [...new Map(list.map((s) => [word(s).text, status(s)])).keys()];
  return (
    <Page id="services" tab={tab} actions={<button type="button" className="ghost" disabled={busy !== null} onClick={onTestAll}>{busy === "all" ? "Testing…" : "Test all again"}</button>}>
      <p className={`status ${top.pill}`} role="status"><strong>{top.text}.</strong> Tested at {fmtTime(state.checked_at)}.</p>
      {error && <p className="err" role="alert">{error}</p>}
      <List key={tab} id={`services-${tab}`} label={deploys ? "Latest deploys" : "Services"} items={list} rowKey={(s) => s.key} pageSize={50}
        empty={deploys ? "No deploys are reported to this site." : "No services to test."}
        search={(s) => [s.label, s.what, s.runs_on, results.get(s.key)?.detail].join(" ")} searchHint={deploys ? "Search projects" : "Search services"}
        filters={[
          { key: "status", label: "Status", options: words.map((w) => ({ value: w, label: w })), test: (s, v) => word(s).text === v },
          { key: "on", label: "Runs on", options: optionsFrom(list, (s) => s.runs_on), test: (s, v) => s.runs_on === v },
        ]}
        tone={(s) => (status(s) === "down" ? "danger" : status(s) === "attention" ? "warn" : undefined)}
        columns={[
          { key: "label", label: deploys ? "Project" : "Service", sort: (s) => s.label, cell: (s) => <><strong>{s.label}</strong><span className="sub">{s.runs_on}</span></> },
          { key: "status", label: "Status", sort: (s) => RANK[status(s)], cell: (s) => { const r = results.get(s.key), w = word(s); return <>
            <span className={`pill ${w.pill}`}>{w.text}</span>{r?.detail && <span className="sub">{r.detail}</span>}
            {(status(s) === "down" || status(s) === "attention") && <a href={`#incidents/new/${s.key}`}>Report an incident</a>}</>; } },
          { key: "ms", label: "Answered in", num: true, sort: (s) => results.get(s.key)?.ms, cell: (s) => millis(results.get(s.key)?.ms ?? null) },
          { key: "at", label: "Last tested", sort: (s) => results.get(s.key)?.checked_at, cell: (s) => { const r = results.get(s.key); return r ? fmtTime(r.checked_at) : "—"; } },
        ]}
        rowActions={(s) => <button type="button" className="ghost" disabled={busy !== null} aria-label={`Test ${s.label}`} onClick={() => onTest(s.key)}>{busy === s.key ? "Testing…" : "Test"}</button>}
        expand={(s) => <About s={s} r={results.get(s.key)} />} />
      {deploys && <p className="hint">A failed deploy leaves the previous version running, so nothing merged since is live.</p>}
    </Page>
  );
}

/** What a test proves and what it can't, and the build log when there is one. */
export function About({ s, r }: { s: Service; r: Result | undefined }) {
  const log = safeLink(r?.link);
  return (
    <div className="stack">
      <Facts rows={[["What it does", s.what], ["This test proves", s.proves], ["It does not prove", s.blind_to]]} />
      {log && <p><a href={log} target="_blank" rel="noopener noreferrer">Open the build log</a></p>}
    </div>
  );
}
