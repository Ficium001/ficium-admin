import type { Request } from "./api";
import type { CatalogProduct } from "./schema";

export const mur = (n: number) => `MUR ${new Intl.NumberFormat("en-MU").format(n)}`;

/** Which currencies it can be asked in, in words. */
export function currencies(p: CatalogProduct): string {
  const all = p.currencies ?? ["MUR"];
  const who = all.length > 1 ? p.currencyRule : "any";
  return all.join(", ") + (who === "pay" ? ": the one the client is paid in" : who === "pay_or_mur" ? ": the one the client is paid in, or MUR" : "");
}

const share = (p: CatalogProduct) => (p.maxPaySharePct ? `${p.maxPaySharePct}%` : "not checked");

/** What a request changes, in a sentence or two. */
export function describe(r: Request): string[] {
  const n: CatalogProduct = r.new_doc; const o = r.current_doc;
  const out: string[] = [];
  if (!o) out.push(`New product, offered from ${mur(n.minAmount)} to ${mur(n.maxAmount)}, ${n.minTerm}–${n.maxTerm} months.`);
  else {
    if (n.active && !o.active) out.push("Switches the product on.");
    if (n.minAmount !== o.minAmount || n.maxAmount !== o.maxAmount) out.push(`Amount ${mur(o.minAmount)}–${mur(o.maxAmount)} → ${mur(n.minAmount)}–${mur(n.maxAmount)}.`);
    if (n.minTerm !== o.minTerm || n.maxTerm !== o.maxTerm) out.push(`Term ${o.minTerm}–${o.maxTerm} → ${n.minTerm}–${n.maxTerm} months.`);
    if (n.maxPaySharePct !== o.maxPaySharePct) out.push(`Most of the pay that loans may take: ${share(o)} → ${share(n)}.`);
    if (currencies(n) !== currencies(o)) out.push(`Currencies ${currencies(o)} → ${currencies(n)}.`);
    if (n.currencyNote !== o.currencyNote) out.push("Also changes the exchange rate warning.");
    if (JSON.stringify(n.questions) !== JSON.stringify(o.questions)) out.push("Also changes the questions.");
    if (JSON.stringify(n.info) !== JSON.stringify(o.info)) out.push("Also changes the info page.");
  }
  return out;
}
