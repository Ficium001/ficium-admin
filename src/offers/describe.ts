import { LOANS } from "../../api/_lib/offers";
import { money } from "../catalog/describe";
import type { ChangeRow } from "../shared/ChangeTable";
import type { Draft, Post, Product, State } from "./api";

/** Posts are written for Mauritius only, so far. */
const mur = (n: number) => money(n, "MUR");

const FIELDS = ["category", "product", "title", "text", "image", "video", "alt", "more", "amount", "term", "days", "starts_at"] as const;
export const draftOf = (p: Draft): Draft => Object.fromEntries(FIELDS.filter((k) => p[k] != null).map((k) => [k, p[k]])) as Draft;
/** What clients see is not this draft. */
export const differs = (p: Post) => !p.shown || FIELDS.some((k) => JSON.stringify(p.shown![k] ?? null) !== JSON.stringify(p[k] ?? null));

export const day = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
export const productOf = (s: State, code: string) => s.products.find((p) => p.code === code);

/** Clients see it now, or will when it starts. */
export const isOn = (p: Post, now = Date.now()) => !!p.shown && Date.parse(p.shown.until) > now;

export function statusOf(p: Post, s: State, now = Date.now()): { label: string; tone: string } {
  const on = isOn(p, now);
  // The app leaves out an offer of a product it doesn't have.
  if (on && !productOf(s, p.shown!.product)?.active) return { label: "Hidden: product is off", tone: "danger" };
  if (p.waiting_by) return { label: "Waiting for approval", tone: "warn" };
  if (on && differs(p)) return { label: "On show, new draft", tone: "warn" };
  if (on) return Date.parse(p.shown!.from) > now ? { label: "Starts later", tone: "ok" } : { label: "On show", tone: "ok" };
  return p.shown ? { label: "Ended", tone: "muted" } : { label: "Draft", tone: "muted" };
}

const example = (d: Partial<Draft>) => (d.amount && d.term ? `${mur(d.amount)} over ${d.term} months` : null);

/** Field by field, in words: what clients see now, and what they would see. */
export function changeRows(p: Post, s: State): ChangeRow[] {
  const words = (d: Draft): [string, string | null][] => [
    ["Category", s.categories.find((c) => c.code === d.category)?.label ?? d.category], ["Product", productOf(s, d.product)?.label ?? d.product],
    ["Title", d.title], ["Text", d.text], ["First photo", d.image ? d.image.split("/").pop()! : "None"], ["Video", d.video ? d.video.split("/").pop()! : null], ["What it shows", d.alt ?? null], ["More photos", d.more ? d.more.map((m, i) => `${i + 2}. ${m.alt ?? m.image.split("/").pop()}`).join(", ") : null], ["Example", example(d)],
    ["Shown for", d.days === 1 ? "1 day" : `${d.days} days`], ["From", d.starts_at ? day(d.starts_at) : "When it is approved"]];
  const before = p.shown && words(p.shown);
  return words(p).map(([field, after], i) => ({ field, before: before?.[i]![1] ?? null, after })).filter((r) => r.after !== null || r.before !== null);
}

/** Each month, to repay an amount over some months at a yearly rate. */
const monthly = (amount: number, term: number, ratePct: number) => { const r = ratePct / 1200; return (amount * r) / (1 - (1 + r) ** -term); };

/** Whose pay a loan's example fits, as the app works it out. The app takes 9% when a product has no example rate. */
export function fitsWhom(p: Product | undefined, amount?: number | null, term?: number | null): string | null {
  if (!p || !LOANS.has(p.productType) || !amount || !term) return null;
  if (!p.maxPaySharePct) return `${p.label} has no limit on the pay in Products, so the app never marks this offer "Fits your pay".`;
  const rate = p.exampleRatePct ?? 9, each = Math.round(monthly(amount, term, rate));
  return `About ${mur(each)} a month at the example rate of ${rate}%. It fits a client without other loans who earns ${mur(Math.ceil((each * 100) / p.maxPaySharePct))} or more: loans may take up to ${p.maxPaySharePct}% of the pay.`;
}
