/** Home (both sites): what needs attention first, then every page and what it is for. */
import { useEffect } from "react";
import { navFor } from "../nav";
import { SITE } from "../site";
import { useLoad } from "../shared/useLoad";
import Page, { Pending } from "../ui/Page";
import List from "../ui/List";
import Icon from "../ui/icons";
import { setPendingCount } from "../approvals/count";
import { loadAttention, type Attention } from "./attention";

export default function HomePage() {
  const { data, error, reload } = useLoad(loadAttention);
  useEffect(() => { if (data) setPendingCount(data.approvals); }, [data]);
  if (!data) return <Pending id="home" error={error} retry={reload} />;
  return <HomeView items={data.items} failed={data.failed} />;
}

function HomeView({ items, failed = [], site = SITE }: { items: Attention[]; failed?: string[]; site?: "app" | "portal" }) {
  return (
    <Page id="home">
      {failed.length > 0 && <p className="status warn" role="alert">Could not be checked: {failed.join(", ")}.</p>}
      <section>
        <h2 style={{ marginBottom: 12 }}>Needs attention</h2>
        <List id="attention" label="Needs attention" items={items} rowKey={(i) => i.href + i.what} href={(i) => i.href} empty="Nothing needs attention."
          tone={(i) => i.tone}
          columns={[
            { key: "what", label: "What", sort: (i) => i.what, cell: (i) => <strong>{i.what}</strong> },
            { key: "where", label: "Page", sort: (i) => i.where, cell: (i) => i.where },
            { key: "n", label: "How many", num: true, sort: (i) => i.n, cell: (i) => i.n },
          ]} />
      </section>
      <section className="section"><h2 style={{ marginBottom: 18 }}>All pages</h2>
        <div className="directory">
          {navFor(site).filter((g) => g.label).map((g) => (
            <div key={g.label}><h3>{g.label}</h3>
              <ul>{g.items.map((i) => <li key={i.key}><a href={`#${i.key}`}><Icon name={i.icon} /><span><b>{i.label}</b><small>{i.about}</small></span></a></li>)}</ul></div>
          ))}
        </div>
      </section>
    </Page>
  );
}
