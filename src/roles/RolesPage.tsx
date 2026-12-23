import { apiFetch } from "../auth/client";
import { useLoad } from "../shared/useLoad";
import List from "../ui/List";
import Page, { Pending } from "../ui/Page";

type Group = { id: string; slug: string; label: string; description: string | null; user_type: string;
  is_system: boolean; active_members: number; modules: { key: string; label: string }[] };

async function load(): Promise<Group[]> {
  const r = await apiFetch("/api/institutions?view=groups");
  const b = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(b.error ?? `Request failed (${r.status})`);
  return b.groups as Group[];
}
const opens = (g: Group) => (g.modules.some((m) => m.key === "*") ? "Everything" : g.modules.length === 0 ? "Nothing" : `${g.modules.length} module${g.modules.length === 1 ? "" : "s"}`);

export default function RolesPage() {
  const { data: groups, error, reload } = useLoad(load);
  if (!groups) return <Pending id="roles" error={error} retry={reload} />;
  return (
    <Page id="roles">
      <List id="roles" label="Bank roles" items={groups} rowKey={(g) => g.id} empty="No roles."
        search={(g) => [g.label, g.slug, g.description, ...g.modules.map((m) => m.label)].join(" ")} searchHint="Search by role or module"
        filters={[{ key: "who", label: "For", options: [{ value: "bank", label: "Banks" }, { value: "admin", label: "Ficium staff" }], test: (g, v) => (g.user_type === "admin") === (v === "admin") }]}
        columns={[
          { key: "label", label: "Role", sort: (g) => g.label, cell: (g) => <><strong>{g.label}</strong><span className="sub">{g.description || g.slug}</span></> },
          { key: "who", label: "For", sort: (g) => g.user_type, cell: (g) => (g.user_type === "admin" ? "Ficium staff" : "Banks") },
          { key: "n", label: "Active users", num: true, sort: (g) => g.active_members, cell: (g) => g.active_members },
          { key: "opens", label: "Opens", sort: (g) => g.modules.length, cell: opens },
        ]}
        expand={(g) => <div className="pills">{g.modules.length === 0 ? "No modules" : g.modules.map((m) => <span key={m.key} className="pill">{m.key === "*" ? "Everything" : m.label}</span>)}</div>} />
    </Page>
  );
}
