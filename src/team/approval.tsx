/** A change to the team as a request to decide, and what it changes. */
import type { Approval } from "../shared/Decide";
import { approve, reject, withdraw, type Change, type Op, type Team } from "./api";

export const OP_LABEL: Record<Op, string> = {
  invite: "Invite", set_roles: "Change groups", reactivate: "Reactivate", reset_login: "Reset sign-in",
  rename: "Rename", group_create: "New group", group_update: "Change group", group_retire: "Retire group",
};
/** A permission in words. */
export const permLabel = (team: Team, code: string) => team.permissions.find((p) => p.code === code)?.description ?? code;
export const changeTitle = (c: Change) => `${OP_LABEL[c.op]}: ${c.target_label}`;

export function Diff({ c, team }: { c: Change; team: Team }) {
  const label = (k: string) => team.groups.find((g) => g.code === k)?.label ?? k;
  const a = c.args; const b = c.before ?? {};
  const list = (v: unknown, f: (s: string) => string = (s) => s) => (Array.isArray(v) ? v.map((x) => f(String(x))).join(", ") : "—");
  const rows: [string, string, string][] = [];
  if (c.op === "invite") rows.push(["Email", "", String(a.email)], ["Name", "", String(a.display_name)], ["Username", "", String(a.username)], ["Groups", "", list(a.roles, label)]);
  if (c.op === "set_roles") rows.push(["Groups", list(b.roles, label), list(a.roles, label)]);
  if (c.op === "rename") rows.push(["Name", String(b.display_name ?? ""), String(a.display_name)]);
  if (c.op === "reactivate") rows.push(["Status", String(b.status ?? ""), "active"]);
  if (c.op === "reset_login") rows.push(["Password", "works", "stops working, link emailed to them"], ["Passkeys", "kept", a.reset_mfa ? "removed, registered again" : "kept"]);
  if (c.op === "group_create" || c.op === "group_update") {
    rows.push(["Name", String(b.label ?? ""), String(a.label)], ["For", String(b.description ?? ""), String(a.description)]);
    const was = new Set((b.permissions as string[] | undefined) ?? []); const now = new Set((a.permissions as string[]) ?? []);
    const added = [...now].filter((p) => !was.has(p)); const removed = [...was].filter((p) => !now.has(p));
    if (added.length) rows.push(["Permissions added", "", added.map((p) => permLabel(team, p)).join("; ")]);
    if (removed.length) rows.push(["Permissions removed", removed.map((p) => permLabel(team, p)).join("; "), ""]);
  }
  if (c.op === "group_retire") rows.push(["Group", "in use", "retired, all permissions removed"]);
  return (
    <div className="change"><table>
      <thead><tr><th></th><th>Now</th><th>After approval</th></tr></thead>
      <tbody>{rows.map(([k, x, y]) => <tr key={k} className="changed"><th>{k}</th><td>{x || "—"}</td><td><strong>{y || "—"}</strong></td></tr>)}</tbody>
    </table></div>
  );
}

export function teamApproval(c: Change, team: Team): Approval {
  const outcome = (r: { result: { status: string; email_sent: boolean } | null }) => {
    const x = r.result;
    if (!x) return `Approved: ${OP_LABEL[c.op].toLowerCase()} for ${c.target_label} is done.`;
    if (x.status === "existing") return `Approved. ${c.target_label} already has a Ficium login, so they can sign in to this site now with it.`;
    if (!x.email_sent) return `Approved, but the email to ${c.target_label} could not be sent. Fix email sending, then re-send from Members.`;
    return c.op === "invite" ? `Approved. ${c.target_label} has been emailed a link to set a password (24 hours).`
      : `Approved. ${c.target_label} is signed out everywhere and has been emailed a link to set a new password.`;
  };
  const aboutMe = c.target_user === team.me.admin_id, may = team.me.permissions.includes("iam.approve");
  return {
    id: c.id, area: "Team", page: "team/members", title: changeTitle(c), maker: c.maker_name, mine: c.maker_id === team.me.admin_id,
    can: may && !aboutMe, blocked: aboutMe ? "This is about you, so someone else must decide." : may ? undefined : "You don't have permission to approve team changes.",
    reason: c.reason, created_at: c.created_at, expires_at: c.expires_at, body: <Diff c={c} team={team} />,
    approve: async (note) => outcome(await approve(c, note || undefined)), reject: (note) => reject(c, note), withdraw: () => withdraw(c),
  };
}
