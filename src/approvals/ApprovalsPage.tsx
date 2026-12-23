/** Approvals (both sites): every change waiting for a second admin, whichever module it belongs to. */
import { useEffect, useState } from "react";
import Decide, { when, type Approval } from "../shared/Decide";
import { useLoad } from "../shared/useLoad";
import List, { optionsFrom } from "../ui/List";
import Page, { Pending } from "../ui/Page";
import { useParts } from "../ui/route";
import { setPendingCount } from "./count";
import { loadApprovals } from "./sources";

export default function ApprovalsPage() {
  const { data, error, reload } = useLoad(loadApprovals);
  const [notice, setNotice] = useState("");
  const open = useParts()[1] ?? null;
  useEffect(() => { if (data) setPendingCount(data.items.length); }, [data]);
  if (!data) return <Pending id="approvals" error={error} retry={reload} />;
  return <ApprovalsView items={data.items} failed={data.failed} notice={notice} open={open} onDone={(m) => { setNotice(m); void reload(); }} />;
}

export function ApprovalsView({ items, failed = [], notice = "", open = null, onDone }: {
  items: Approval[]; failed?: string[]; notice?: string; open?: string | null; onDone: (msg: string) => void;
}) {
  const state = (a: Approval) => (a.mine ? "yours" : a.can ? "you" : "other");
  const LABEL = { you: "You can decide", yours: "You asked", other: "Someone else decides" };
  return (
    <Page id="approvals">
      {notice && <p className="status ok" role="status">{notice}</p>}
      {failed.length > 0 && <p className="status warn" role="alert">These queues could not be read, so requests may be missing: {failed.join(", ")}.</p>}
      <List id="approvals" label="Approvals" items={items} rowKey={(a) => a.id} open={open} empty="Nothing is waiting for a second admin."
        search={(a) => [a.title, a.area, a.maker, a.reason].join(" ")} searchHint="Search by change, person or reason"
        filters={[
          { key: "area", label: "Module", options: optionsFrom(items, (a) => a.area), test: (a, v) => a.area === v },
          { key: "state", label: "Decision", options: optionsFrom(items, state, (v) => LABEL[v as keyof typeof LABEL]), test: (a, v) => state(a) === v },
        ]}
        columns={[
          { key: "title", label: "Change", sort: (a) => a.title, cell: (a) => <strong>{a.title}</strong> },
          { key: "area", label: "Module", sort: (a) => a.area, cell: (a) => a.area },
          { key: "maker", label: "Asked by", sort: (a) => a.maker, cell: (a) => (a.mine ? "You" : a.maker) },
          { key: "when", label: "Asked", sort: (a) => a.created_at, cell: (a) => when(a.created_at) },
          { key: "state", label: "Decision", sort: state, cell: (a) => <span className={`pill ${state(a) === "you" ? "warn" : ""}`}>{LABEL[state(a)]}</span> },
        ]}
        expand={(a) => <Decide a={a} onDone={onDone} />} />
    </Page>
  );
}
