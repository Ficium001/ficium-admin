/**
 * The admin menu: modules, their pages, and each page's tabs. The menu, the search (Ctrl K) and
 * the page headers all read this file. Each site lists only its own modules, and its API only
 * serves them. The keys are the addresses (#clients, #compliance/documents), so bookmarks work.
 */
import { SITE } from "./site";

type Tab = { key: string; label: string };
export type Item = { key: string; label: string; about: string; icon: string; tabs?: Tab[]; words?: string };
export type Group = { label: string; items: Item[] };

const t = (...pairs: [string, string][]): Tab[] => pairs.map(([key, label]) => ({ key, label }));

const HOME: Item = { key: "home", label: "Home", icon: "House", about: "What needs attention, and where everything is." };
const APPROVALS: Item = { key: "approvals", label: "Approvals", icon: "CircleCheck", words: "pending second admin four eyes authorise",
  about: "Every change waiting for a second admin. You can't approve your own." };
const START: Group = { label: "", items: [HOME, APPROVALS] };

const ACCESS: Item[] = [
  { key: "team", label: "Team", icon: "Users", words: "staff admins invite permissions passkey", about: "Who can use this site, and what their groups let them do.",
    tabs: t(["members", "Members"], ["groups", "Groups"], ["history", "History"]) },
  { key: "credentials", label: "Keys and tokens", icon: "KeyRound", words: "secrets api key expiry rotation", about: "Every key and token in use, where it is kept and when it must be replaced. The keys themselves are never stored here.",
    tabs: t(["active", "In use"], ["retired", "Retired"]) },
];
const monitoring = (audit: Tab[], traffic: Tab[] = []): Group => ({ label: "Monitoring", items: [
  { key: "services", label: "Services", icon: "Activity", words: "status uptime deploys health", about: "Whether every service this site depends on is answering right now.",
    tabs: t(["running", "Services"], ["deploys", "Latest deploys"]) },
  { key: "incidents", label: "Incidents", icon: "TriangleAlert", words: "outage breach commissioner", about: "What went wrong, who is on it and what changes so it doesn't happen again.",
    tabs: t(["open", "Open"], ["closed", "Closed"]) },
  { key: "traffic", label: "API traffic", icon: "ArrowLeftRight", words: "channels pause resume calls errors request id", about: "Calls in the last 24 hours, by channel. Pausing one takes effect at once; starting it again needs a second admin.",
    tabs: [...t(["in", "Coming in"], ["out", "Going out"]), ...traffic, ...t(["history", "History"])] },
  { key: "audit", label: "Audit log", icon: "ScrollText", words: "events history trail", about: "Everything done here and who did it. Entries can't be edited or deleted.", tabs: audit },
] });

export const APP_NAV: Group[] = [
  START,
  { label: "Customers", items: [
    { key: "clients", label: "Borrowers", icon: "UserRound", words: "client customer suspend reinstate", about: "Look a borrower up by email, name or id. Every search, and every borrower you open, is recorded." },
    { key: "reviews", label: "KYC reviews", icon: "ScanFace", words: "identity verification selfie", about: "Identity checks the automated system couldn't settle. Opening a case is recorded.",
      tabs: t(["waiting", "Waiting"], ["decided", "Decided"]) },
    { key: "cases", label: "Complaints and cases", icon: "MessageSquareWarning", words: "support problem question feedback", about: "Every complaint, problem or question from a borrower, with an owner and a deadline.",
      tabs: t(["open", "Open"], ["answered", "Answered"], ["register", "Complaints register"], ["targets", "Targets"]) },
    { key: "privacy", label: "Data protection", icon: "ShieldCheck", words: "gdpr dpa erasure retention", about: "Requests from people about their personal data. Each must be answered within a month.",
      tabs: t(["open", "Open"], ["closed", "Closed"], ["retention", "Retention schedule"]) },
  ] },
  { label: "Marketplace", items: [
    { key: "marketplace", label: "Performance", icon: "ChartNoAxesColumn", words: "funnel bids requests liquidity", about: "Whether requests get bids, how fast, and how many become deals. Totals only: nobody is named.",
      tabs: t(["overview", "Overview"], ["products", "By product"]) },
    { key: "products", label: "Products", icon: "Package", words: "catalogue questions quiz limits", about: "What borrowers can ask for, the limits, and the questions each product asks.",
      tabs: t(["list", "Products"], ["quiz", "Quiz"], ["history", "History"]) },
    { key: "offers", label: "Offers", icon: "Tag", words: "promotions posts publish video analytics report views clicks saved shared", about: "What Ficium posts on the app's Offers tab, for a number of days. Never a bank's advert: a client asks, and banks reply.",
      tabs: t(["list", "Offers"], ["report", "Reporting"], ["categories", "Categories"], ["history", "History"]) },
    { key: "client-information", label: "Client information", icon: "EyeOff", words: "anonymity disclosure share", about: "When banks see each item about a client. Showing it earlier needs a second admin.",
      tabs: t(["items", "Items"], ["history", "History"]) },
  ] },
  { label: "App", items: [
    { key: "markets", label: "Countries", icon: "Globe", words: "market open pause currency time zone mobile dial code salary borrower sign-up", about: "Where people can sign up to the borrower app, and the rules there. Opening or changing an open country needs a second admin.",
      tabs: t(["list", "Countries"], ["history", "History"]) },
    { key: "settings", label: "App settings", icon: "SlidersHorizontal", words: "configuration parameters", about: "How the borrower app behaves. Making it safer applies at once; making it less safe needs a second admin.",
      tabs: t(["settings", "Settings"], ["history", "History"]) },
    { key: "faqs", label: "Common questions", icon: "MessageCircleQuestionMark", words: "faq fixie answers help", about: "Ready answers clients read next to Fixie, using none of their messages. A second admin approves what they see.",
      tabs: t(["list", "Questions"], ["history", "History"]) },
    { key: "kyc", label: "KYC settings", icon: "BadgeCheck", words: "identity checks required fields", about: "Which identity checks run, and what a borrower must fill in.",
      tabs: t(["checks", "Checks"], ["fields", "Required fields"], ["history", "History"]) },
    { key: "releases", label: "App releases", icon: "Smartphone", words: "ios android version minimum", about: "Which phone app versions may still run, and how many borrowers are on each.",
      tabs: t(["versions", "Versions"], ["errors", "App errors"], ["history", "History"]) },
  ] },
  { label: "Access", items: ACCESS },
  monitoring(t(["admin", "Entries"], ["health", "Health"])),
];

export const PORTAL_NAV: Group[] = [
  START,
  { label: "Banks", items: [
    { key: "institutions", label: "Banks", icon: "Landmark", words: "institutions modules suspend products four eyes", about: "Every bank on Ficium: its products, modules and controls. Changes need a second admin.",
      tabs: t(["list", "Banks"], ["anonymity", "Anonymous bids"], ["history", "History"]) },
    { key: "applications", label: "Applications", icon: "FileInput", words: "onboarding register provision", about: "Institutions that applied to join. One person reviews; creating the bank needs a second admin.",
      tabs: t(["open", "Open"], ["closed", "Closed"]) },
    { key: "compliance", label: "Compliance", icon: "FolderCheck", words: "documents waiver licence", about: "A bank can bid once every required document is approved and in date, or while a waiver is active.",
      tabs: t(["banks", "Banks"], ["documents", "Required documents"], ["history", "History"]) },
    { key: "commission", label: "Commission", icon: "Percent", words: "fees rates statement invoice", about: "What Ficium charges a bank on each booked deal. The most specific rule wins.",
      tabs: t(["rates", "Rates"], ["past", "Past rates"], ["statement", "Statements"], ["history", "History"]) },
  ] },
  { label: "Platform", items: [
    { key: "countries", label: "Countries", icon: "Globe", words: "market open currency time zone apr wording public holidays calendar days off", about: "Which countries are open, the rules offers follow there, and the public holidays banks don't work.",
      tabs: t(["list", "Countries"], ["holidays", "Public holidays"], ["history", "History"]) },
    { key: "roles", label: "Bank roles", icon: "IdCard", words: "groups permissions", about: "The role templates bank users are given. They apply to every bank, so they change only through a reviewed release." },
  ] },
  { label: "Access", items: ACCESS },
  monitoring(t(["portal", "Banks"], ["admin", "This site"], ["health", "Health"]), t(["banks", "By bank"])),
];

export const navFor = (site: "app" | "portal"): Group[] => (site === "portal" ? PORTAL_NAV : APP_NAV);
export const itemsOf = (nav: Group[]): Item[] => nav.flatMap((g) => g.items);
/** A page's words and tabs. Some pages are on both sites with different tabs (Audit log), so this site's come first. */
export const pageInfo = (key: string, site = SITE): Item | undefined =>
  [...itemsOf(navFor(site)), ...itemsOf(navFor(site === "app" ? "portal" : "app"))].find((i) => i.key === key);

/** The page for a URL hash, or Home when the hash names nothing on this site. */
export function sectionFrom(hash: string, nav: Group[]): string {
  // "#incidents/new/deploy_auth": the page is the part before the first "/", the rest is for the page.
  const k = hash.replace(/^#/, "").split("/")[0] ?? "";
  return itemsOf(nav).find((i) => i.key === k)?.key ?? "home";
}

/** Where a page sits, for the path at the top. */
export function locate(key: string, nav: Group[]): { group: string; label: string } | null {
  for (const g of nav) for (const i of g.items) if (i.key === key) return { group: g.label, label: i.label };
  return null;
}

export type Hit = { href: string; label: string; under: string; icon: string };
/** Pages and tabs matching what was typed: names first, then what a page is about. */
export function findPages(q: string, nav: Group[]): Hit[] {
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const hits: (Hit & { rank: number })[] = [];
  const rank = (name: string, rest: string) => {
    const n = name.toLowerCase(), all = `${n} ${rest.toLowerCase()}`;
    return words.every((w) => n.includes(w)) ? (n.startsWith(words[0] ?? "") ? 0 : 1) : words.every((w) => all.includes(w)) ? 2 : -1;
  };
  for (const g of nav) for (const i of g.items) {
    const r = rank(i.label, `${i.about} ${i.words ?? ""} ${g.label}`);
    if (r >= 0) hits.push({ href: `#${i.key}`, label: i.label, under: g.label, icon: i.icon, rank: r });
    if (words.length) for (const tab of i.tabs ?? []) {
      const x = rank(tab.label, i.label);
      if (x >= 0) hits.push({ href: `#${i.key}/${tab.key}`, label: tab.label, under: i.label, icon: i.icon, rank: x + 0.5 });
    }
  }
  return hits.sort((a, b) => a.rank - b.rank).map(({ rank: _, ...h }) => h);
}
