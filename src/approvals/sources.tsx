/**
 * Everything that can wait for a second admin, module by module, in one shape. Each module keeps
 * its own API and permissions; a queue this admin may not read is left out, not shown as an error.
 */
import { claims } from "../auth/client";
import ChangeTable from "../shared/ChangeTable";
import type { Approval } from "../shared/Decide";
import { SITE } from "../site";
import * as banks from "../institutions/api";
import { describe as describeBank } from "../institutions/describe";
import * as applications from "../applications/api";
import { invitesText } from "../applications/invites";
import { bankHost } from "../shared/slug";
import * as compliance from "../compliance/api";
import * as commission from "../commission/api";
import { describe as describeRate } from "../commission/describe";
import * as team from "../team/api";
import { teamApproval } from "../team/approval";
import * as traffic from "../traffic/api";
import * as clients from "../clients/api";
import * as kyc from "../kyc/api";
import { CHECKS, RULES, isFieldRule } from "../../api/_lib/checks";
import * as settings from "../settings/api";
import { show } from "../settings/show";
import * as catalog from "../catalog/api";
import { describe as describeProduct } from "../catalog/describe";
import { inCountry } from "../catalog/address";
import * as markets from "../markets/api";
import { changes as marketChanges, title as marketTitle, consequence as marketConsequence } from "../markets/describe";
import * as faqs from "../faqs/api";
import * as offers from "../offers/api";
import OfferMedia from "../offers/Media";
import { changeRows, day as longDay } from "../offers/describe";
import * as releases from "../releases/api";
import { NAME as PLATFORM, impact, raises, termsRows } from "../releases/terms";

type Source = { area: string; load: () => Promise<Approval[]> };
const day = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { dateStyle: "medium" });
const pendingOnly = <T extends { status: string }>(l: T[]) => l.filter((r) => r.status === "pending");
const mineByEmail = (email: string) => email.toLowerCase() === (claims()?.email?.toLowerCase() ?? "");
const lower = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

/** Bank-side requests carry the maker's email and leave the permission check to the server. */
const fromEmail = (r: { id: string; maker_email: string; reason: string; created_at: string }) =>
  ({ id: r.id, maker: r.maker_email, mine: mineByEmail(r.maker_email), can: true, reason: r.reason, created_at: r.created_at });

const bankItem = (area: string, page: string, title: string, r: banks.ChangeRequest): Approval => ({
  ...fromEmail(r), area, page, title, body: <ChangeTable r={r} />, grave: r.op === "institution.suspend", approveLabel: "Approve and apply",
  approve: async (note) => {
    const i = (await banks.approve(r, note)).invite;
    return !i ? undefined : "error" in i ? `Approved, but the invitation was not sent: ${i.error}`
      : i.email_sent ? "Approved. The invitation was emailed to the new admin." : "Approved, but the email did not leave. Ask again to re-send.";
  },
  reject: (note) => banks.reject(r, note), withdraw: () => banks.withdraw(r),
});

const PORTAL: Source[] = [
  { area: "Banks", load: async () => pendingOnly((await banks.load()).requests).filter((r) => r.op !== "institution.provision")
      .map((r) => bankItem("Banks", "institutions/list", describeBank(r), r)) },
  { area: "Applications", load: async () => pendingOnly((await applications.load("open")).requests).map((r): Approval => {
      const admins = r.args.admins;
      return {
        ...fromEmail(r), area: "Applications", page: "applications/open", title: `Create ${r.target_label}`, approveLabel: "Approve and create",
        body: <>
          <p>Contract {r.args.contract_reference}, {r.args.deployment_model}{r.args.portal_slug ? `, signs in at ${bankHost(r.args.portal_slug)}` : ""}.</p>
          {admins ? <><p>Administrators ({admins.length}), each invited to set a password:</p>
              <ul className="bullets">{admins.map((x, i) => <li key={x.email}>{x.name} &lt;{x.email}&gt;{i === 0 ? " (primary)" : ""}</li>)}</ul></>
            : r.args.second_admin_email && <p>Second admin corrected to {r.args.second_admin_name} &lt;{r.args.second_admin_email}&gt;</p>}
          <ChangeTable r={r} />
        </>,
        consequence: `Approving creates the bank (unapproved) and its ${admins?.length ?? 2} admin logins, then emails each admin a set-password link.`,
        approve: async (note) => invitesText(await applications.approveProvision(r, note)),
        reject: (note) => applications.rejectProvision(r, note), withdraw: () => applications.withdrawProvision(r),
      };
    }) },
  { area: "Compliance", load: async () => pendingOnly((await compliance.loadOverview()).requests).map((r): Approval => ({
      ...fromEmail(r), area: "Compliance", page: "compliance/banks", approveLabel: "Approve and apply",
      title: `${r.institution_name}: ${r.action === "grant" ? `waive the document gate until ${day(r.waived_until!)}` : "revoke the waiver"}`,
      consequence: r.action === "grant" ? `While the waiver is active, ${r.institution_name} can bid without its required documents approved.` : undefined,
      approve: async (note) => { await compliance.approveWaiver(r, note); }, reject: (note) => compliance.rejectWaiver(r, note), withdraw: () => compliance.withdrawWaiver(r),
    })) },
  { area: "Compliance", load: async () => pendingOnly((await compliance.loadDocTypes()).requests).map((r): Approval => ({
      ...fromEmail(r), area: "Compliance", page: "compliance/documents", title: `Required document: ${r.target_label}`, body: <ChangeTable r={r} />, approveLabel: "Approve and apply",
      approve: async (note) => { await compliance.approveDocType(r, note); }, reject: (note) => compliance.rejectDocType(r, note), withdraw: () => compliance.withdrawDocType(r),
    })) },
  { area: "Commission", load: async () => pendingOnly((await commission.load()).requests).map((r): Approval => ({
      ...fromEmail(r), area: "Commission", page: "commission/rates", title: describeRate(r), body: <ChangeTable r={r} />, approveLabel: "Approve and apply",
      approve: async (note) => { await commission.approve(r, note); }, reject: (note) => commission.reject(r, note), withdraw: () => commission.withdraw(r),
    })) },
  { area: "Countries", load: async () => {
      const v = await banks.loadCountries();
      const name = (code: string) => v.countries.find((c) => c.country === code)?.name ?? code;
      return pendingOnly(v.requests).map((r) => bankItem("Countries", "countries/list",
        r.op === "holidays.set" ? `Public holidays: ${name(r.target_label.slice(0, 2))}${r.target_label.slice(2)}` : `Yearly cost wording: ${name(r.target_label)}`, r));
    } },
];

/** App-side modules answer with whether this admin may approve. */
type Asked = { id: string; maker: string; mine: boolean; reason: string; created_at: string; expires_at: string };
const asked = (r: Asked, can: boolean) => ({ id: r.id, maker: r.maker, mine: r.mine, can, reason: r.reason, created_at: r.created_at, expires_at: r.expires_at });
type Decider<R> = (op: "approve" | "reject" | "withdraw", r: R, note?: string) => Promise<unknown>;
const decider = <R,>(fn: Decider<R>, r: R) => ({
  approve: async (note: string) => { await fn("approve", r, note || undefined); }, reject: (note: string) => fn("reject", r, note), withdraw: () => fn("withdraw", r),
});

const APP: Source[] = [
  { area: "Borrowers", load: async () => { const v = await clients.search(""); return pendingOnly(v.pending).map((r): Approval => ({
      ...asked(r, v.can_approve), area: "Borrowers", page: `clients/${r.client_id}`, grave: r.action === "suspend",
      title: `${r.action === "suspend" ? "Suspend" : "Reinstate"} borrower ${r.client_id.slice(0, 8)}`,
      body: <p><a href={`#clients/${r.client_id}`}>Open the borrower</a></p>,
      consequence: r.action === "suspend" ? "Suspending blocks sign-in, ends every session and closes requests still out for offers." : "Reinstating lets the borrower sign in again. Closed requests stay closed.",
      approveLabel: r.action === "suspend" ? "Approve suspension" : "Approve reinstatement", ...decider(clients.decideAccess, r),
    })); } },
  { area: "KYC settings", load: async () => { const v = await kyc.load(); return pendingOnly(v.requests).map((r): Approval => {
      const rule = RULES.find((c) => c.key === r.check_key), field = isFieldRule(r.check_key), name = rule?.name ?? r.check_key;
      return { ...asked(r, v.can.approve), area: "KYC settings", page: `kyc/${field ? "fields" : "checks"}`, grave: CHECKS.some((c) => c.key === r.check_key && c.critical),
        title: field ? `Make ${name.toLowerCase()} optional` : `Turn off ${name.toLowerCase()}`, approveLabel: field ? "Approve: make it optional" : "Approve: turn it off",
        consequence: rule && (field ? `Borrowers could skip this: ${lower(rule.confirms)}` : `New verifications would no longer confirm this: ${lower(rule.confirms)}`), ...decider(kyc.decide, r) };
    }); } },
  { area: "Settings", load: async () => { const v = await settings.load(); return pendingOnly(v.requests).map((r): Approval => {
      const s = v.settings.find((x) => x.key === r.key), info = s?.group === settings.CLIENT_INFORMATION;
      return { ...asked(r, v.can.approve), area: info ? "Client information" : "App settings", page: info ? "client-information/items" : "settings/settings",
        title: `${s?.label ?? r.key}: ${s ? show(s, r.new_value) : JSON.stringify(r.new_value)}`,
        body: s && <ChangeTable r={{ change: { rows: [{ field: s.label, before: show(s, s.value), after: show(s, r.new_value) }] } }} hint={null} />,
        consequence: info ? "Banks would see this item earlier." : "This makes the app less safe than it is now.", ...decider(settings.decide, r) };
    }); } },
  { area: "Products", load: async () => {
      // A catalogue is read per country: Mauritius's says where else something waits.
      const v = await catalog.load();
      const others = await Promise.all(v.countries.filter((c) => c.country !== v.country && c.pending > 0).map((c) => catalog.load(c.country)));
      const name = (c = "MU") => (c === "MU" ? "" : `, ${v.countries.find((x) => x.country === c)?.name ?? c}`);
      return [v, ...others].flatMap((s) => pendingOnly(s.requests)).map((r): Approval => ({
      ...asked(r, v.can.approve), area: "Products", page: inCountry("products/list", r.country ?? "MU"), title: `${r.new_doc.label}${name(r.country)}`,
      body: <ul className="bullets">{describeProduct(r).map((d) => <li key={d}>{d}</li>)}</ul>, ...decider(catalog.decide, r),
    })); } },
  { area: "Countries", load: async () => { const v = await markets.load(); return pendingOnly(v.requests).map((r): Approval => ({
      ...asked(r, v.can.approve), area: "Countries", page: "markets/list", title: marketTitle(r), grave: r.new_status !== r.old_status,
      body: <ChangeTable r={{ change: { rows: marketChanges(r) } }} hint={null} />, consequence: marketConsequence(r), ...decider(markets.decide, r),
    })); } },
  { area: "Common questions", load: async () => { const v = await faqs.load(); return v.faqs.filter((f) => f.waiting_by).map((f): Approval => ({
      id: f.id, area: "Common questions", page: "faqs/list", title: `${f.shown ? "New text" : "Show clients"}: ${f.question}`,
      maker: f.waiting_by!, mine: f.mine, can: v.can.approve && !f.edited_by_me, blocked: f.edited_by_me ? "You wrote this text, so someone else must approve it." : undefined,
      reason: `Show this to clients in ${f.country}`, created_at: f.waiting_since!,
      body: <ChangeTable r={{ change: { rows: (["topic", "question", "answer"] as const).map((k) => ({ field: faqs.NAMES[k], before: f.shown?.[k] ?? null, after: f[k] })) } }} hint={null} />,
      consequence: "Clients see it within a minute.", approveLabel: "Approve: show it", ...decider(faqs.decide, f),
    })); } },
  { area: "Offers", load: async () => { const v = await offers.load(); return v.posts.filter((p) => p.waiting_by).map((p): Approval => ({
      id: p.id, area: "Offers", page: "offers/list", title: `${p.shown ? "Change" : "Show clients"}: ${p.title}`,
      maker: p.waiting_by!, mine: p.mine, can: v.can.approve && !p.edited_by_me, blocked: p.edited_by_me ? "You wrote this, so someone else must approve it." : undefined,
      reason: `Show this to clients in ${p.country}`, created_at: p.waiting_since!,
      body: <><OfferMedia of={p} /><ChangeTable r={{ change: { rows: changeRows(p, v) } }} hint={null} /></>,
      consequence: `Clients see it ${p.starts_at && Date.parse(p.starts_at) > Date.now() ? `from ${longDay(p.starts_at)}` : "within a minute or two"}. Check that it names no bank, gives no rate and promises nothing, also in every photo and the video.`,
      approveLabel: "Approve: show it", ...decider(offers.decide, p),
    })); } },
  { area: "App releases", load: async () => { const v = await releases.load(); return pendingOnly(v.requests).map((r): Approval => ({
      ...asked(r, v.can_approve), area: "App releases", page: "releases/versions", title: `Version policy: ${PLATFORM[r.platform]}`, grave: raises(r),
      body: <ChangeTable r={{ change: { rows: termsRows(r.before, r) } }} hint={null} />, consequence: impact(r.platform, r.before.min_version, r.min_version, v.usage) ?? undefined,
      approveLabel: "Approve change", ...decider(releases.decide, r),
    })); } },
];

const BOTH: Source[] = [
  { area: "Team", load: async () => { const v = await team.loadTeam(); return pendingOnly(v.changes).map((c) => teamApproval(c, v)); } },
  { area: "API traffic", load: async () => { const v = await traffic.load(); return pendingOnly(v.requests).map((r): Approval => {
      const c = v.channels.find((x) => x.key === r.channel_key);
      return { ...asked(r, v.can_approve), area: "API traffic", page: `traffic/${c?.direction === "outbound" ? "out" : "in"}`, title: `Resume ${c?.label ?? r.channel_key}`,
        consequence: "Traffic stays stopped until this is approved.", approveLabel: "Approve: resume traffic", ...decider(traffic.decide, r) };
    }); } },
];

/** Every queue this admin can read, longest waiting first; and the names of any that failed. */
export async function loadApprovals(site = SITE): Promise<{ items: Approval[]; failed: string[] }> {
  const sources = [...(site === "portal" ? PORTAL : APP), ...BOTH];
  const got = await Promise.allSettled(sources.map((s) => s.load()));
  const denied = (e: unknown) => /permission|not allowed|forbidden/i.test((e as Error)?.message ?? "");
  return {
    items: got.flatMap((g) => (g.status === "fulfilled" ? g.value : [])).sort((a, b) => a.created_at.localeCompare(b.created_at)),
    failed: [...new Set(got.flatMap((g, i) => (g.status === "rejected" && !denied(g.reason) ? [sources[i]!.area] : [])))],
  };
}
