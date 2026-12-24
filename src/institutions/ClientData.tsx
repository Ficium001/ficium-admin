/** Where a bank's client data is kept and, for an on-premise bank, whether its database can be reached. */
import type { Institution } from "./api";

/** What is wrong with an on-premise bank's own database, or null. */
export const trouble = (i: Institution) => (!i.connector ? null : !i.connector.name ? "Database not connected"
  : !i.connector.online ? "Database not reachable" : i.connector.refused > 0 ? "Database refuses data" : null);

/** Why its connector could not keep something (portal-api core/onprem/connectors.py, PROBLEMS). */
const WHY: Record<string, string> = {
  database: "its database refused it, and the connector's log says why", not_known_here: "its connector is too old and needs an update",
  does_not_open: "it was sealed for another key file", file_damaged: "a file arrived damaged",
  file_exists: "a file with that name is already there with other content",
};

export default function ClientData({ inst }: { inst: Institution }) {
  const c = inst.connector;
  if (inst.deployment_model !== "on_prem" || !c) return <>With Ficium</>;
  const seen = c.last_seen_at ? new Date(c.last_seen_at).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" }) : null;
  return (
    <>In its own database (on-premise){" "}<span className={`pill ${trouble(inst) ? (c.name ? "danger" : "warn") : "ok"}`}>{trouble(inst) ?? "Connected"}</span>
      <span className="sub">{!c.name ? "Its administrators connect it in their portal, under Setup, On-premise. It can't bid before that."
        : [c.database, c.version && `connector ${c.version}`, seen ? `last heard ${seen}` : "never heard from", c.waiting > 0 && `${c.waiting} on the way to it`].filter(Boolean).join(", ")}</span>
      {c.refused > 0 && <span className="sub">{c.refused} could not be stored there{c.problem && `: ${WHY[c.problem] ?? c.problem}`}</span>}
    </>
  );
}
