import { useMemo, useState } from "react";
import History from "../shared/History";
import { useLoad } from "../shared/useLoad";
import List, { optionsFrom } from "../ui/List";
import Page, { Facts, Pending, WaitingNote, useTab } from "../ui/Page";
import { Diff, OP_LABEL, changeTitle, permLabel } from "./approval";
import { type Admin, type Change, type Group, type SignInPolicy, type Team, ask, cutOff, loadTeam, resend } from "./api";

const MIN_REASON = 10;
const fmt = (s: string | null | undefined) =>
  s ? new Date(s).toLocaleString("en-MU", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "never";
const errText = (x: unknown) => (x instanceof Error ? x.message : "Something went wrong");
const cap = (x: string) => x.charAt(0).toUpperCase() + x.slice(1);

export default function TeamPage() {
  const tab = useTab("team");
  const { data, error, reload } = useLoad(loadTeam);
  const [notice, setNotice] = useState("");
  const [inviting, setInviting] = useState(false);
  const [editing, setEditing] = useState<Group | "new" | null>(null);
  if (!data) return <Pending id="team" error={error} retry={reload} />;
  const can = (p: string) => data.me.permissions.includes(p);
  const ctx: Ctx = { data, can, label: (k) => data.groups.find((g) => g.code === k)?.label ?? k,
    done: (msg) => { setNotice(msg); setInviting(false); setEditing(null); void reload(); } };
  return (
    <Page id="team" tab={tab} counts={{ members: data.admins.filter((a) => a.status !== "disabled").length }}
      actions={can("iam.manage") && (tab === "members" ? !inviting && <button className="primary" onClick={() => setInviting(true)}>Invite someone</button>
        : tab === "groups" && !editing && <button className="primary" onClick={() => setEditing("new")}>New group</button>)}>
      {notice && <p className="status ok" role="status">{notice}</p>}
      {error && <p className="status danger" role="alert">{error}</p>}
      {tab === "members" && <>
        {inviting && <InviteForm ctx={ctx} onCancel={() => setInviting(false)} onDone={ctx.done} />}
        <SignInMode policy={data.sign_in} error={data.sign_in_error} />
        {data.identity_error && <p className="status warn" role="status">Sign-in details (passkey, set-up, last activity) could not be loaded: {data.identity_error}</p>}
        <Members ctx={ctx} />
      </>}
      {tab === "groups" && (editing ? <GroupForm ctx={ctx} group={editing === "new" ? null : editing} onCancel={() => setEditing(null)} onDone={ctx.done} /> : <Groups ctx={ctx} onEdit={setEditing} />)}
      {tab === "history" && <History id="team-history" items={data.changes.filter((c) => c.status !== "pending").map((c) => ({
        id: c.id, title: changeTitle(c), outcome: c.status, by: c.checker_email, asked: c.maker_name, when: c.decided_at ?? c.created_at, reason: c.reason, note: c.decision_note,
        body: <><Diff c={c} team={data} />{c.result && "email_sent" in c.result && !c.result.email_sent && c.result.status !== "existing" && <p className="err">The email was not sent: re-send it from Members.</p>}</> }))} />}
    </Page>
  );
}

const MODE_TEXT: Record<SignInPolicy["mode"], string> = {
  passkey_only: "Passkey only: no password. Staff confirm with their face, fingerprint or device PIN.",
  password_and_passkey: "Password, then a passkey (face, fingerprint or device PIN).",
  unknown: "Not a recognised staff sign-in mode. Check the identity realm now.",
};

/** Read-only: the mode is changed by a reviewed change to the identity realm, never from this site. */
export function SignInMode({ policy, error }: { policy?: SignInPolicy; error?: string }) {
  if (error) return <p className="status warn" role="status">Staff sign-in mode could not be read: {error}</p>;
  if (!policy) return null;
  const weak = policy.mode === "unknown" || policy.passkey_user_verification !== "required" || !policy.passkey_discoverable;
  return (
    <p className={`status ${weak ? "danger" : "ok"}`} aria-label="Staff sign-in">
      <strong>Staff sign-in:</strong> {MODE_TEXT[policy.mode]}
      {policy.mode !== "unknown" && (policy.passkey_user_verification !== "required" || !policy.passkey_discoverable)
        && " The passkey policy is weaker than required."}
      {policy.session_hours ? ` A sign-in lasts up to ${policy.session_hours} h.` : ""}
      <span className="muted"> Changed only through a reviewed change to the identity realm ({policy.flow || "no flow"}).</span>
    </p>
  );
}

type Ctx = { data: Team; can: (p: string) => boolean; done: (msg: string) => void; label: (code: string) => string };

function useBusy() {
  const [busy, setBusy] = useState(false); const [err, setErr] = useState("");
  const run = (fn: () => Promise<unknown>, after: (r: any) => void) => async () => {
    setBusy(true); setErr("");
    try { after(await fn()); } catch (x) { setErr(errText(x)); } finally { setBusy(false); }
  };
  return { busy, err, run };
}

function Reason({ id, value, onChange, hint }: { id: string; value: string; onChange: (v: string) => void; hint?: string }) {
  return (
    <div className="fld"><label htmlFor={id}>Reason</label>
      <input id={id} value={value} onChange={(e) => onChange(e.target.value)} maxLength={2000} />
      <span className="hint">{hint ?? `Saved in the audit log with your name. At least ${MIN_REASON} characters.`}</span></div>
  );
}

function GroupPicker({ groups, value, onChange }: { groups: Group[]; value: string[]; onChange: (v: string[]) => void }) {
  return (
    <fieldset className="fld"><legend>Groups</legend>
      {groups.filter((g) => !g.retired).map((g) => (
        <label key={g.code} className="check">
          <input type="checkbox" checked={value.includes(g.code)}
            onChange={(e) => onChange(e.target.checked ? [...value, g.code] : value.filter((x) => x !== g.code))} />
          <span><strong>{g.label}</strong> — {g.description}</span>
        </label>
      ))}
    </fieldset>
  );
}

// ─────────────────────────────────────────────────────────── members
function signIn(a: Admin): { text: string; tone: "" | "ok" | "warn" | "danger" } {
  const l = a.login;
  if (!l) return { text: a.status === "invited" ? "Invitation sent" : "No sign-in details", tone: "warn" };
  if (!l.activated) return { text: "Hasn't finished setting up", tone: "warn" };
  if (l.locked) return { text: "Locked (too many tries)", tone: "danger" };
  if (!l.mfa_enabled) return { text: "No passkey yet", tone: "warn" };
  return { text: "Passkey set up", tone: "ok" };
}
const statusTone = (s: Admin["status"]) => (s === "active" ? "ok" : s === "invited" ? "warn" : "danger");

function Members({ ctx }: { ctx: Ctx }) {
  const { data } = ctx;
  const waiting = (a: Admin) => data.changes.filter((c) => c.status === "pending" && c.target_user === a.id);
  const invites = data.changes.filter((c) => c.status === "pending" && c.op === "invite");
  const STATUS = ["active", "invited", "suspended", "disabled"] as const;
  return (
    <>
      {invites.length > 0 && <div style={{ marginBottom: 16 }}><WaitingNote id={invites[0]!.id}>Invitations waiting for a second admin: {invites.map((c) => c.target_label).join(", ")}.</WaitingNote></div>}
      <List id="team" label="Members" items={data.admins} rowKey={(a) => a.id} empty="Nobody yet." initialSort={{ key: "name", dir: "asc" }}
        search={(a) => [a.display_name, a.email, a.login?.username].join(" ")} searchHint="Search by name, email or username"
        filters={[
          { key: "status", label: "Status", options: STATUS.map((v) => ({ value: v, label: cap(v) })), test: (a, v) => a.status === v },
          { key: "group", label: "Group", options: data.groups.filter((g) => !g.retired).map((g) => ({ value: g.code, label: g.label })), test: (a, v) => a.roles.includes(v) },
        ]}
        tone={(a) => (a.status === "disabled" ? "muted" : undefined)}
        columns={[
          { key: "name", label: "Name", sort: (a) => a.display_name, cell: (a) => <><strong>{a.display_name}</strong><span className="sub">{a.email}</span></> },
          { key: "groups", label: "Groups", sort: (a) => a.roles.map(ctx.label).join(), cell: (a) => a.roles.map(ctx.label).join(", ") || "None" },
          { key: "status", label: "Status", sort: (a) => a.status, cell: (a) => <span className="pills"><span className={`pill ${statusTone(a.status)}`}>{cap(a.status)}</span>{waiting(a).length > 0 && <span className="pill warn">Change waiting</span>}</span> },
          { key: "signin", label: "Sign-in", sort: (a) => signIn(a).text, cell: (a) => { const si = signIn(a); return si.tone === "ok" ? si.text : <span className={`pill ${si.tone}`}>{si.text}</span>; } },
          { key: "seen", label: "Last seen", sort: (a) => a.last_seen_at, cell: (a) => cap(fmt(a.last_seen_at)) },
        ]}
        expand={(a, close) => <Manage ctx={ctx} admin={a} waiting={waiting(a)} onDone={(m) => { close(); ctx.done(m); }} />} />
    </>
  );
}

function InviteForm({ ctx, onCancel, onDone }: { ctx: Ctx; onCancel: () => void; onDone: (msg: string) => void }) {
  const [email, setEmail] = useState(""); const [name, setName] = useState(""); const [username, setUsername] = useState("");
  const [touchedUser, setTouchedUser] = useState(false);
  const [roles, setRoles] = useState<string[]>(["read_only"]); const [reason, setReason] = useState("");
  const { busy, err, run } = useBusy();
  const suggested = email.split("@")[0]?.toLowerCase().replace(/[^a-z0-9._-]/g, "") ?? "";
  const user = touchedUser ? username : suggested;
  const ok = /^[^@\s]+@ficium\.net$/i.test(email.trim()) && name.trim().length >= 2
    && /^[a-z0-9][a-z0-9._-]{2,39}$/.test(user) && roles.length > 0 && reason.trim().length >= MIN_REASON;
  return (
    <form className="panel form" onSubmit={(e) => { e.preventDefault();
      run(() => ask("invite", { email: email.trim(), display_name: name.trim(), username: user, roles }, reason.trim()),
        () => onDone(`Invitation for ${email.trim()} is waiting for a second admin. Once approved, they get an email (valid 24 hours) to confirm their address and register a passkey on their device.`))(); }}>
      <h2>Invite someone</h2>
      <div className="two">
        <div className="fld"><label htmlFor="ie">Ficium email</label>
          <input id="ie" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required /></div>
        <div className="fld"><label htmlFor="in">Full name</label>
          <input id="in" value={name} onChange={(e) => setName(e.target.value)} required maxLength={120} /></div>
      </div>
      <div className="fld"><label htmlFor="iu">Username</label>
        <input id="iu" value={user} onChange={(e) => { setTouchedUser(true); setUsername(e.target.value.toLowerCase().replace(/\s+/g, "")); }} required maxLength={40} />
        <span className="hint">What they type to sign in. 3–40 letters, digits, dot, dash or underscore. If they already sign in to the
          other admin site, use the same username: no new login is made.</span></div>
      <GroupPicker groups={ctx.data.groups} value={roles} onChange={setRoles} />
      <Reason id="ir" value={reason} onChange={setReason} />
      {err && <p className="err" role="alert">{err}</p>}
      <div className="actions">
        <button type="button" className="ghost" onClick={onCancel} disabled={busy}>Cancel</button>
        <button className="primary" disabled={!ok || busy}>{busy ? "Sending…" : "Ask for approval"}</button>
      </div>
    </form>
  );
}

function Manage({ ctx, admin, waiting, onDone }: { ctx: Ctx; admin: Admin; waiting: Change[]; onDone: (msg: string) => void }) {
  const { data, can } = ctx;
  const self = admin.id === data.me.admin_id;
  const [roles, setRoles] = useState(admin.roles); const [name, setName] = useState(admin.display_name);
  const [mfa, setMfa] = useState(false); const [reason, setReason] = useState("");
  const { busy, err, run } = useBusy();
  const r = reason.trim(); const okReason = r.length >= MIN_REASON;
  const rolesChanged = roles.slice().sort().join() !== admin.roles.slice().sort().join();
  const asked = (what: string) => `${what} for ${admin.display_name} is waiting for a second admin.`;
  const l = admin.login;
  return (
    <div className="form">
      <Facts rows={[
        ["Username", l?.username ?? "—"], ["Sign-in", `${signIn(admin).text}${l?.last_login_at ? `, last active ${fmt(l.last_login_at)}` : ""}`],
        ["Added", `${fmt(admin.created_at)}${admin.created_by ? ` by ${admin.created_by}` : ""}`],
      ]} />
      {waiting.length > 0 && <WaitingNote id={waiting[0]!.id}>Waiting for a second admin: {waiting.map((c) => OP_LABEL[c.op].toLowerCase()).join(", ")}.</WaitingNote>}
      {self && <p className="muted">This is you. Someone else must ask for changes to your groups, name, sign-in or status.</p>}
      {!self && can("iam.manage") && <>
        {admin.status === "invited" && (
          <div className="actions left">
            <button className="ghost" disabled={busy} onClick={run(() => resend(admin.email), (x) => {
              if (!x.email_sent) throw new Error("The invitation email could not be sent. Check the email setup (Resend).");
              onDone(`Invitation re-sent to ${admin.email}.`);
            })}>Re-send invitation</button>
          </div>
        )}
        {admin.status !== "disabled" && <GroupPicker groups={data.groups} value={roles} onChange={setRoles} />}
        {admin.status !== "disabled" && (
          <div className="fld"><label htmlFor={`n-${admin.id}`}>Full name</label>
            <input id={`n-${admin.id}`} value={name} onChange={(e) => setName(e.target.value)} maxLength={120} /></div>
        )}
        {(admin.status === "active" || admin.status === "suspended") && (
          <label className="check"><input type="checkbox" checked={mfa} onChange={(e) => setMfa(e.target.checked)} />
            <span>When resetting sign-in, also remove their passkeys (lost or replaced device)</span></label>
        )}
        <Reason id={`r-${admin.id}`} value={reason} onChange={setReason} hint={`Required for any change below. At least ${MIN_REASON} characters.`} />
        {err && <p className="err" role="alert">{err}</p>}
        <div className="actions">
          {admin.status === "active" && <button className="ghost destructive-ghost" disabled={!okReason || busy}
            onClick={run(() => cutOff(admin, "suspended", r), (x: { signed_out?: boolean; signout_error?: string }) => onDone(`${admin.display_name} is suspended, effective now.${x?.signout_error ? ` Their open sessions could not be ended (${x.signout_error}); they still cannot act here.` : x?.signed_out ? " Their sessions have ended." : ""}`))}>Suspend now</button>}
          {admin.status !== "disabled" && <button className="ghost destructive-ghost" disabled={!okReason || busy}
            onClick={run(() => cutOff(admin, "disabled", r), (x: { signed_out?: boolean; signout_error?: string }) => onDone(`${admin.display_name} is disabled, effective now.${x?.signout_error ? ` Their open sessions could not be ended (${x.signout_error}); they still cannot act here.` : x?.signed_out ? " Their sessions have ended." : ""}`))}>Disable now</button>}
          {(admin.status === "suspended" || admin.status === "disabled") && <button className="ghost" disabled={!okReason || busy}
            onClick={run(() => ask("reactivate", {}, r, admin.id), () => onDone(asked("Reactivation")))}>Ask to reactivate</button>}
          {(admin.status === "active" || admin.status === "suspended") && <button className="ghost" disabled={!okReason || busy}
            onClick={run(() => ask("reset_login", { reset_mfa: mfa }, r, admin.id), () => onDone(asked(mfa ? "Sign-in and passkey reset" : "Sign-in reset")))}>
            Ask to reset sign-in</button>}
          {admin.status !== "disabled" && <button className="ghost" disabled={!okReason || busy || name.trim() === admin.display_name || name.trim().length < 2}
            onClick={run(() => ask("rename", { display_name: name.trim() }, r, admin.id), () => onDone(asked("Rename")))}>Ask to rename</button>}
          {admin.status !== "disabled" && <button className="primary" disabled={!okReason || !rolesChanged || roles.length === 0 || busy}
            onClick={run(() => ask("set_roles", { roles }, r, admin.id), () => onDone(asked("Group change")))}>Ask to change groups</button>}
        </div>
        <p className="hint">A sign-in reset signs them out everywhere, makes their password stop working and emails them (only them) a
          link to set a new one. Nobody ever sees a password.</p>
      </>}
    </div>
  );
}

// ─────────────────────────────────────────────────────────── groups
function PermissionPicker({ ctx, value, onChange }: { ctx: Ctx; value: string[]; onChange: (v: string[]) => void }) {
  const byArea = useMemo(() => {
    const m = new Map<string, { code: string; description: string }[]>();
    for (const p of ctx.data.permissions) { const k = p.code.split(".")[0]!; m.set(k, [...(m.get(k) ?? []), p]); }
    return [...m.entries()];
  }, [ctx.data.permissions]);
  return (
    <fieldset className="fld"><legend>Permissions</legend>
      {byArea.map(([area, ps]) => (
        <div key={area}><h3 style={{ marginTop: 8 }}>{cap(area.replace(/_/g, " "))}</h3>
          {ps.map((p) => (
            <label key={p.code} className="check">
              <input type="checkbox" checked={value.includes(p.code)}
                onChange={(e) => onChange(e.target.checked ? [...value, p.code] : value.filter((x) => x !== p.code))} />
              <span>{p.description} <span className="muted">({p.code})</span></span>
            </label>
          ))}
        </div>
      ))}
    </fieldset>
  );
}

function Groups({ ctx, onEdit }: { ctx: Ctx; onEdit: (g: Group) => void }) {
  const kind = (g: Group) => (g.retired ? "Retired" : g.is_system ? "Built-in" : "Custom");
  const waiting = (g: Group) => ctx.data.changes.find((c) => c.status === "pending" && c.target_key === g.code && c.op.startsWith("group_"));
  return (
    <>
      <p className="muted" style={{ marginBottom: 16 }}>A group is a set of permissions; people can be in more than one. Every change needs a second admin.</p>
      <List id="groups" label="Groups" items={ctx.data.groups} rowKey={(g) => g.code} empty="No groups."
        search={(g) => [g.label, g.description, ...g.members.map((m) => m.display_name), ...g.permissions.map((p) => permLabel(ctx.data, p))].join(" ")} searchHint="Search by group, person or permission"
        filters={[{ key: "kind", label: "Kind", options: optionsFrom(ctx.data.groups, kind), test: (g, v) => kind(g) === v }]}
        tone={(g) => (g.retired ? "muted" : undefined)}
        columns={[
          { key: "label", label: "Group", sort: (g) => g.label, cell: (g) => <><strong>{g.label}</strong><span className="sub">{g.description}</span></> },
          { key: "kind", label: "Kind", sort: kind, cell: (g) => <span className="pills">{kind(g)}{waiting(g) && <span className="pill warn">Change waiting</span>}</span> },
          { key: "members", label: "Members", num: true, sort: (g) => g.members.length, cell: (g) => g.members.length },
          { key: "perms", label: "Permissions", num: true, sort: (g) => g.permissions.length, cell: (g) => g.permissions.length },
        ]}
        expand={(g) => { const w = waiting(g); return <div className="stack">
          <Facts rows={[["Members", g.members.length === 0 ? "Nobody" : g.members.map((m) => m.display_name).join(", ")]]} />
          <ul className="bullets">{g.permissions.map((p) => <li key={p}>{permLabel(ctx.data, p)} <span className="muted">({p})</span></li>)}</ul>
          {w ? <WaitingNote id={w.id} /> : <GroupActions ctx={ctx} g={g} onEdit={() => onEdit(g)} />}
        </div>; }} />
    </>
  );
}

function GroupActions({ ctx, g, onEdit }: { ctx: Ctx; g: Group; onEdit: () => void }) {
  const [reason, setReason] = useState(""); const [retiring, setRetiring] = useState(false);
  const { busy, err, run } = useBusy();
  if (!ctx.can("iam.manage") || g.retired) return null;
  if (g.locked) return <p className="hint">This group can't be changed.</p>;
  if (!retiring) return (
    <div className="actions left">
      <button className="ghost" onClick={onEdit}>Change</button>
      {!g.is_system && g.members.length === 0 && <button className="ghost destructive-ghost" onClick={() => setRetiring(true)}>Retire</button>}
    </div>
  );
  return (
    <div className="confirm grave">
      <Reason id={`gr-${g.code}`} value={reason} onChange={setReason} />
      {err && <p className="err" role="alert">{err}</p>}
      <div className="actions"><button className="ghost" disabled={busy} onClick={() => setRetiring(false)}>Cancel</button>
        <button className="primary destructive" disabled={busy || reason.trim().length < MIN_REASON}
          onClick={run(() => ask("group_retire", { code: g.code }, reason.trim()), () => ctx.done(`Retiring ${g.label} is waiting for a second admin.`))}>Ask to retire</button></div>
    </div>
  );
}

function GroupForm({ ctx, group, onCancel, onDone }: { ctx: Ctx; group: Group | null; onCancel: () => void; onDone: (m: string) => void }) {
  const [label, setLabel] = useState(group?.label ?? ""); const [desc, setDesc] = useState(group?.description ?? "");
  const [perms, setPerms] = useState<string[]>(group?.permissions ?? []); const [reason, setReason] = useState("");
  const [code, setCode] = useState(""); const [touched, setTouched] = useState(false);
  const { busy, err, run } = useBusy();
  const key = group ? group.code : touched ? code : label.trim().toLowerCase().replace(/[^a-z]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 40);
  const ok = label.trim().length >= 2 && desc.trim().length >= 1 && perms.length > 0 && reason.trim().length >= MIN_REASON
    && /^[a-z][a-z_]{2,39}$/.test(key);
  return (
    <form className="panel form" onSubmit={(e) => { e.preventDefault();
      run(() => ask(group ? "group_update" : "group_create", { code: key, label: label.trim(), description: desc.trim(), permissions: perms }, reason.trim()),
        () => onDone(`${group ? "Changes to" : "New group"} ${label.trim()} ${group ? "are" : "is"} waiting for a second admin.`))(); }}>
      <h2>{group ? `Change ${group.label}` : "New group"}</h2>
      <div className="two">
        <div className="fld"><label htmlFor="gl">Name</label><input id="gl" value={label} onChange={(e) => setLabel(e.target.value)} maxLength={60} required /></div>
        <div className="fld"><label htmlFor="gk">Key</label>
          <input id="gk" value={key} disabled={!!group} onChange={(e) => { setTouched(true); setCode(e.target.value.toLowerCase()); }} maxLength={40} />
          <span className="hint">Fixed once created. Lowercase letters and underscores.</span></div>
      </div>
      <div className="fld"><label htmlFor="gd">What it is for</label><input id="gd" value={desc} onChange={(e) => setDesc(e.target.value)} maxLength={300} required /></div>
      <PermissionPicker ctx={ctx} value={perms} onChange={setPerms} />
      <Reason id="gr" value={reason} onChange={setReason} />
      {err && <p className="err" role="alert">{err}</p>}
      <div className="actions">
        <button type="button" className="ghost" onClick={onCancel} disabled={busy}>Cancel</button>
        <button className="primary" disabled={!ok || busy}>{busy ? "Sending…" : "Ask for approval"}</button>
      </div>
    </form>
  );
}
