/**
 * App releases (app site): which phone app versions may still run, and how
 * many borrowers are on each one.
 *
 * Every change is four-eyes: this page files a request, a different admin
 * approves it, and only then does it reach the apps. The admin database
 * enforces that; the page only shows what a change would do before it is asked.
 */
import { useState } from "react";
import { MIN_REASON } from "../../api/_lib/checks";
import ChangeTable from "../shared/ChangeTable";
import { when as fmt } from "../shared/Decide";
import History from "../shared/History";
import { useLoad } from "../shared/useLoad";
import List, { optionsFrom } from "../ui/List";
import Page, { Facts, Fold, Pending, WaitingNote, useTab } from "../ui/Page";
import { load, request, type Loaded, type Platform, type Policy, type Terms, type Usage } from "./api";
import { NAME, STORE, impact, people, termsRows } from "./terms";
import { blockedBy, compareVersions, isVersion, statusOf, type VersionStatus } from "./versions";

const LINK_EXAMPLE: Record<Platform, string> = {
  ios: "https://apps.apple.com/app/id1234567890",
  android: "https://play.google.com/store/apps/details?id=net.ficium.app",
};
const KIND: Record<string, string> = { error: "Uncaught error", rejection: "Failed background task", render: "Screen failed to draw" };

/** The page for App releases: the policy for each store, the errors the apps report, and past requests. */
export default function ReleasesPage() {
  const { data: state, setData, error, reload } = useLoad(load);
  if (!state) return <Pending id="releases" error={error} retry={reload} />;
  // A change answers with the fresh policy and requests; usage is kept from the last full load.
  return <ReleasesView state={state} onRequest={async (platform, terms, reason) => setData({ ...state, ...(await request(platform, terms, reason)) })} />;
}

/** The page for a loaded state. No data access of its own, so it can be rendered and checked directly. */
export function ReleasesView({ state, onRequest, initialEditing = null, tab: asked }: {
  state: Loaded; tab?: string; initialEditing?: Platform | null;
  onRequest: (platform: Platform, terms: Terms, reason: string) => Promise<void>;
}) {
  const here = useTab("releases");
  const tab = asked ?? here;
  const [editing, setEditing] = useState<Platform | null>(initialEditing);
  return (
    <Page id="releases" tab={tab}>
      {tab === "versions" && <>
        {state.usage_error && <p className="status warn" role="status"><strong>Usage numbers are missing.</strong> {state.usage_error}. The policy below is still correct.</p>}
        <p className="muted" style={{ marginBottom: 12 }}>Anything older than the minimum shows “Update Ficium to continue” and can't be used until it is updated.</p>
        {state.policy.map((p) => (
          <Store key={p.platform} policy={p} usage={state.usage} canRequest={state.can_request}
            waitingId={state.requests.find((r) => r.platform === p.platform && r.status === "pending")?.id}
            editing={editing === p.platform} lockedOut={editing !== null && editing !== p.platform} onEdit={(on) => setEditing(on ? p.platform : null)}
            onRequest={async (terms, reason) => { await onRequest(p.platform, terms, reason); setEditing(null); }} />
        ))}
      </>}
      {tab === "errors" && <Errors state={state} />}
      {tab === "history" && <History id="releases-history" items={state.requests.filter((r) => r.status !== "pending").map((r) => ({
        id: r.id, title: NAME[r.platform], outcome: r.status, by: r.checker, asked: r.maker, when: r.decided_at ?? r.created_at, reason: r.reason, note: r.decision_note,
        body: <ChangeTable r={{ change: { rows: termsRows(r.before, r) } }} decided hint={null} /> }))} />}
    </Page>
  );
}

const STATUS_LABEL: Record<VersionStatus, { text: string; pill: string }> = {
  blocked: { text: "Blocked: must update", pill: "danger" },
  supported: { text: "Allowed", pill: "" },
  latest: { text: "Latest", pill: "ok" },
  ahead: { text: "Newer than recorded", pill: "warn" },
};

function Store({ policy, usage, waitingId, canRequest, editing, lockedOut, onEdit, onRequest }: {
  policy: Policy; usage: Usage | null; waitingId: string | undefined; canRequest: boolean;
  editing: boolean; lockedOut: boolean; onEdit: (on: boolean) => void;
  onRequest: (terms: Terms, reason: string) => Promise<void>;
}) {
  const platform = policy.platform;
  const rows = (usage?.versions ?? []).filter((u) => u.platform === platform);
  const inApp = usage?.policy.find((x) => x.platform === platform)?.version;
  const delivered = inApp === undefined ? null : inApp >= policy.version;
  const total7 = rows.reduce((n, u) => n + u.active_7d, 0), total30 = rows.reduce((n, u) => n + u.active_30d, 0);
  const { blocked } = blockedBy(policy.min_version, platform, rows);
  const word = (v: string) => STATUS_LABEL[statusOf(v, policy)];
  return (
    <Fold title={NAME[platform]} note={delivered === null ? "Delivery to the apps unknown" : delivered ? "In force in the apps" : "Approved, not yet delivered to the apps (retried hourly)"}>
      <div className="stack">
        <Facts rows={[
          ["Latest version in the store", policy.latest_version], ["Minimum version allowed", policy.min_version],
          ["Store link", policy.store_url ? <a href={policy.store_url} target="_blank" rel="noreferrer noopener">{policy.store_url}</a> : "Not set: the update screen shows no button"],
          ["Last changed", policy.version === 0 ? "Never (starting values)" : <>{fmt(policy.updated_at)}{policy.updated_by ? `, approved by ${policy.updated_by}` : ""}</>],
        ]} />
        {waitingId ? <WaitingNote id={waitingId} />
          : editing ? <Ask policy={policy} usage={usage} onCancel={() => onEdit(false)} onSave={onRequest} />
          : canRequest ? <div className="actions left"><button type="button" className="ghost" disabled={lockedOut} onClick={() => onEdit(true)}>Change the policy</button></div>
          : <p className="hint">You can see this page but not ask for changes.</p>}
        {usage === null ? <p className="muted">Versions in use: unavailable.</p>
          : rows.length === 0 ? <p className="muted">No borrower has used this app in the last 30 days.</p> : <>
            <List id={`versions-${platform}`} label={`Versions in use, ${NAME[platform]}`} items={rows} rowKey={(u) => u.app_version} empty="None."
              filters={[{ key: "state", label: "Under this policy", options: optionsFrom(rows, (u) => word(u.app_version).text), test: (u, v) => word(u.app_version).text === v }]}
              columns={[
                { key: "version", label: "Version", sort: (u) => u.app_version, cell: (u) => <strong>{u.app_version}</strong> },
                { key: "d7", label: "Active, 7 days", num: true, sort: (u) => u.active_7d, cell: (u) => u.active_7d.toLocaleString("en-GB") },
                { key: "d30", label: "Active, 30 days", num: true, sort: (u) => u.active_30d, cell: (u) => u.active_30d.toLocaleString("en-GB") },
                { key: "state", label: "Under this policy", sort: (u) => word(u.app_version).text, cell: (u) => <span className={`pill ${word(u.app_version).pill}`}>{word(u.app_version).text}</span> },
              ]} />
            <p className="hint">All versions: {total7.toLocaleString("en-GB")} active in 7 days, {total30.toLocaleString("en-GB")} in 30. {blocked > 0 ? `${people(blocked)} blocked now` : "No one is blocked"}. Signed-in borrowers only, counted once by the version they last used. As of {fmt(usage.generated_at)}.</p>
          </>}
      </div>
    </Fold>
  );
}

function Errors({ state }: { state: Loaded }) {
  const list = state.usage?.errors ?? [];
  const minimum = (platform: string) => state.policy.find((p) => p.platform === platform);
  if (!state.usage) return <p className="status warn">The borrower app could not be reached, so its errors are missing.</p>;
  return (
    <>
      <p className="muted" style={{ marginBottom: 16 }}>Reported by signed-in apps in the last 7 days, with emails, tokens, ids and long numbers removed. Crashes in the native shell appear in the store consoles, not here.</p>
      <List id="app-errors" label="App errors" items={list} rowKey={(e) => `${e.platform}-${e.app_version}-${e.fingerprint}`} empty="No errors reported in the last 7 days." initialSort={{ key: "people", dir: "desc" }}
        search={(e) => [e.message, e.route, e.location, e.app_version].join(" ")} searchHint="Search by message or screen"
        filters={[
          { key: "platform", label: "App", options: optionsFrom(list, (e) => e.platform, (v) => NAME[v as Platform] ?? v), test: (e, v) => e.platform === v },
          { key: "version", label: "Version", options: optionsFrom(list, (e) => e.app_version), test: (e, v) => e.app_version === v },
          { key: "kind", label: "Kind", options: optionsFrom(list, (e) => e.kind, (v) => KIND[v] ?? v), test: (e, v) => e.kind === v },
        ]}
        columns={[
          { key: "message", label: "Error", sort: (e) => e.message, cell: (e) => <><strong>{e.message}</strong><span className="sub">{KIND[e.kind] ?? e.kind}{e.route ? `, on ${e.route}` : ""}</span></> },
          { key: "version", label: "Version", sort: (e) => e.app_version, cell: (e) => { const p = minimum(e.platform); return `${e.app_version}${p && statusOf(e.app_version, p) === "blocked" ? " (blocked)" : ""}`; } },
          { key: "people", label: "Borrowers", num: true, sort: (e) => e.borrowers_7d, cell: (e) => e.borrowers_7d.toLocaleString("en-GB") },
          { key: "times", label: "Times", num: true, sort: (e) => e.occurrences_7d, cell: (e) => e.occurrences_7d.toLocaleString("en-GB") },
          { key: "seen", label: "Last seen", sort: (e) => e.last_seen_at, cell: (e) => (e.last_seen_at ? fmt(e.last_seen_at) : "—") },
        ]}
        expand={(e) => <Facts rows={[["App", NAME[e.platform as Platform] ?? e.platform], ["Where in the code", e.location ? <code>{e.location}</code> : null], ["Fingerprint", <code>{e.fingerprint}</code>]]} />} />
    </>
  );
}

function Ask({ policy, usage, onCancel, onSave }: {
  policy: Policy; usage: Usage | null; onCancel: () => void; onSave: (terms: Terms, reason: string) => Promise<void>;
}) {
  const platform = policy.platform;
  const [latest, setLatest] = useState(policy.latest_version);
  const [min, setMin] = useState(policy.min_version);
  const [url, setUrl] = useState(policy.store_url);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  const l = latest.trim(), m = min.trim(), u = url.trim();
  const formatOk = isVersion(l) && isVersion(m);
  const tooHigh = formatOk && compareVersions(m, l) > 0;
  const changed = l !== policy.latest_version || m !== policy.min_version || u !== policy.store_url;
  const ok = formatOk && !tooHigh && changed && reason.trim().length >= MIN_REASON;
  const effect = formatOk && !tooHigh ? impact(platform, policy.min_version, m, usage) : null;
  const raises = formatOk && compareVersions(m, policy.min_version) > 0;

  return (
    <form className={`confirm ${raises ? "grave" : ""}`}
      onSubmit={async (e) => { e.preventDefault(); if (!ok) return; setBusy(true); setErr("");
        try { await onSave({ latest_version: l, min_version: m, store_url: u }, reason.trim()); } catch (x) { setErr((x as Error).message); setBusy(false); } }}>
      <div className="two">
        <div className="fld">
          <label htmlFor={`latest-${platform}`}>Latest version in the store</label>
          <input id={`latest-${platform}`} value={latest} inputMode="decimal" autoComplete="off" maxLength={17}
            onChange={(e) => setLatest(e.target.value)} aria-describedby={`latest-h-${platform}`} />
          <p className="hint" id={`latest-h-${platform}`}>Change this only once that version is public on {STORE[platform]}.</p>
        </div>
        <div className="fld">
          <label htmlFor={`min-${platform}`}>Minimum version allowed</label>
          <input id={`min-${platform}`} value={min} inputMode="decimal" autoComplete="off" maxLength={17}
            onChange={(e) => setMin(e.target.value)} aria-describedby={`min-h-${platform}`} aria-invalid={tooHigh || undefined} />
          <p className="hint" id={`min-h-${platform}`}>Older versions stop working until updated.</p>
        </div>
      </div>
      <div className="fld">
        <label htmlFor={`url-${platform}`}>Store link (where “Update now” goes)</label>
        <input id={`url-${platform}`} value={url} type="url" autoComplete="off" maxLength={300} placeholder={LINK_EXAMPLE[platform]}
          onChange={(e) => setUrl(e.target.value)} />
      </div>

      {!formatOk && <p className="err" role="alert">Versions must look like 1.4.2.</p>}
      {tooHigh && <p className="err" role="alert">The minimum cannot be higher than the latest version in the store: people would be told to update to something they cannot get.</p>}
      {effect && <p className="consequence">{effect}</p>}
      <p className="consequence">A second admin must approve this before anything changes in the apps.</p>

      <label htmlFor={`why-${platform}`}>Why are you making this change?</label>
      <textarea id={`why-${platform}`} rows={2} value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)}
        placeholder="e.g. 1.2.0 is live in the store; 1.1.x has the session bug fixed in 1.2.0" />
      <p className="hint">{reason.trim().length >= MIN_REASON ? "This reason is saved in the history with your name." : `At least ${MIN_REASON} characters.`}</p>
      {err && <p className="err" role="alert">{err}</p>}
      <div className="actions">
        <button type="button" className="ghost" onClick={onCancel} disabled={busy}>Cancel</button>
        <button type="submit" className={raises ? "primary destructive" : "primary"} disabled={!ok || busy}>
          {busy ? "Saving…" : "Ask for approval"}
        </button>
      </div>
    </form>
  );
}
