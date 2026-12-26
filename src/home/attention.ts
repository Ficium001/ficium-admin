/** Counts for Home. Services are not tested here: that has its own page, and takes a while. */
import * as applications from "../applications/api";
import { loadApprovals } from "../approvals/sources";
import * as cases from "../cases/api";
import { deadline as caseDue } from "../cases/CasesPage";
import * as compliance from "../compliance/api";
import * as credentials from "../credentials/api";
import * as privacy from "../data-protection/api";
import { deadline as requestDue } from "../data-protection/DataProtectionPage";
import * as incidents from "../incidents/api";
import * as reviews from "../kyc-reviews/api";
import { SITE } from "../site";

export type Attention = { what: string; where: string; href: string; n: number; tone?: "warn" | "danger" };
const some = (l: Attention[]) => l.filter((a) => a.n > 0);

const APP: [string, () => Promise<Attention[]>][] = [
  ["KYC reviews", async () => [{ what: "Identity checks waiting for a decision", where: "KYC reviews", href: "#reviews/waiting", n: (await reviews.listCases()).cases.filter((r) => r.waiting && !r.decision).length }]],
  ["Complaints and cases", async () => { const v = await cases.load(); const { open } = v; const late = open.filter((c) => caseDue(c).pill === "danger").length;
    return [{ what: "New requests from the app", where: "Complaints and cases", href: "#cases/new", n: cases.fresh(v).length, tone: "warn" }, { what: "Cases past or at their deadline", where: "Complaints and cases", href: "#cases/open", n: late, tone: "danger" }, { what: "Other open cases", where: "Complaints and cases", href: "#cases/open", n: open.length - late }]; }],
  ["Data protection", async () => { const v = await privacy.load(); const late = v.open.filter((r) => requestDue(r).pill === "danger").length;
    return [{ what: "Data requests past or at their deadline", where: "Data protection", href: "#privacy/open", n: late, tone: "danger" }, { what: "Other open data requests", where: "Data protection", href: "#privacy/open", n: v.open.length - late }]; }],
];
const PORTAL: [string, () => Promise<Attention[]>][] = [
  ["Applications", async () => { const { applications: l } = await applications.load("open");
    return [{ what: "New applications to review", where: "Applications", href: "#applications/open", n: l.filter((a) => a.status === "submitted" || a.status === "in_review").length, tone: "warn" },
      { what: "Approved, waiting for a contract", where: "Applications", href: "#applications/open", n: l.filter((a) => a.status === "approved").length }]; }],
  ["Compliance", async () => { const { overview } = await compliance.loadOverview();
    return [{ what: "Bank documents to review", where: "Compliance", href: "#compliance/banks", n: overview.reduce((n, b) => n + b.docs_pending, 0), tone: "warn" },
      { what: "Banks that cannot bid", where: "Compliance", href: "#compliance/banks", n: overview.filter((b) => !b.can_bid).length }]; }],
];
const BOTH: [string, () => Promise<Attention[]>][] = [
  ["Incidents", async () => { const { open } = await incidents.load(); const major = open.filter((i) => i.severity <= 2).length;
    return [{ what: "Serious incidents open", where: "Incidents", href: "#incidents/open", n: major, tone: "danger" }, { what: "Minor incidents open", where: "Incidents", href: "#incidents/open", n: open.length - major }]; }],
  ["Keys and tokens", async () => { const { items } = await credentials.load();
    return [{ what: "Keys or tokens expired", where: "Keys and tokens", href: "#credentials/active", n: items.filter((e) => e.state === "expired").length, tone: "danger" },
      { what: "Keys or tokens due within 14 days", where: "Keys and tokens", href: "#credentials/active", n: items.filter((e) => e.state === "due_soon").length, tone: "warn" }]; }],
];

/** Reads each module once; one this admin may not open is left out. */
export async function loadAttention(): Promise<{ items: Attention[]; failed: string[]; approvals: number }> {
  const parts = [...(SITE === "portal" ? PORTAL : APP), ...BOTH];
  const [queue, ...got] = await Promise.all([loadApprovals(), ...parts.map(([, f]) => f().then((v) => ({ v, e: "" }), (e: Error) => ({ v: [] as Attention[], e: e.message })))]);
  const rank = { danger: 0, warn: 1, none: 2 };
  return {
    approvals: queue.items.length,
    items: some([{ what: "Changes you can approve", where: "Approvals", href: "#approvals", n: queue.items.filter((a) => a.can && !a.mine).length, tone: "warn" }, ...got.flatMap((g) => g.v)])
      .sort((a, b) => rank[a.tone ?? "none"] - rank[b.tone ?? "none"]),
    failed: [...queue.failed, ...got.flatMap((g, i) => (g.e && !/permission|not allowed|forbidden/i.test(g.e) ? [parts[i]![0]] : []))],
  };
}
