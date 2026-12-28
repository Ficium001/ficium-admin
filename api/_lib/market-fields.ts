/**
 * The rules of one country (portal-api market.set, db/111 and db/147): what each is called, what it may be, and how it
 * reads. The form, the check on our server and the page an approver sees all use this list. portal-api checks it again.
 */
export type MarketValue = string | number | boolean;
type Field = { label: string; hint?: string } & (
  | { kind: "text"; min: number; max: number; pattern?: RegExp; wrong?: string }
  | { kind: "number"; min: number; max: number; unit: string }
  | { kind: "yes_no" }
  | { kind: "choice"; options: Record<string, string> });

export const MARKET_FIELDS = {
  status: { label: "Bidding", kind: "choice", options: { draft: "Closed", live: "Open" } },
  timezone: { label: "Time zone", kind: "text", min: 3, max: 60, pattern: /^[A-Za-z0-9_+\-/]+$/, wrong: "looks like Africa/Nairobi",
    hint: "What new banks start with. Banks already here keep theirs." },
  locale: { label: "Dates and numbers", kind: "text", min: 2, max: 35, pattern: /^[a-z]{2,3}(-[A-Z][a-z]{3})?(-[A-Z]{2})?$/, wrong: "looks like en-KE",
    hint: "Language and country, such as en-KE. It sets how dates and amounts are written, not the language of the screens." },
  id_document_label: { label: "ID number is called", kind: "text", min: 2, max: 40 },
  acceptance_days: { label: "Days to accept after bidding closes", kind: "number", min: 0, max: 60, unit: "days" },
  max_improvements: { label: "Times a bank can improve an offer", kind: "number", min: 0, max: 10, unit: "times" },
  default_validity_days: { label: "An offer usually stays valid", kind: "number", min: 1, max: 365, unit: "days" },
  max_validity_days: { label: "Longest an offer can stay valid", kind: "number", min: 1, max: 365, unit: "days" },
  disclosure: { label: "Bank names", kind: "choice", options: { bank_choice: "The bank chooses", named_only: "Always shown" } },
  late_charges_required: { label: "Offers must state late charges", kind: "yes_no" },
  reference_required: { label: "Offers must state the reference rate", kind: "yes_no" },
  apr_label: { label: "Name clients see", kind: "text", min: 2, max: 30, hint: "For the yearly cost of a loan, every fee counted." },
  apr_note: { label: "Explanation", kind: "text", min: 0, max: 300 },
  apr_method: { label: "Worked out as", kind: "choice", options: { nominal: "Monthly cost × 12", effective: "Monthly cost, compounded" } },
} as const satisfies Record<string, Field>;
export type MarketKey = keyof typeof MARKET_FIELDS;
export type MarketRules = Record<MarketKey, MarketValue>;
export const MARKET_KEYS = Object.keys(MARKET_FIELDS) as MarketKey[];

/** Why this value can't be used, or null. */
export function marketProblem(key: MarketKey, v: unknown): string | null {
  const f: Field = MARKET_FIELDS[key];
  if (f.kind === "yes_no") return typeof v === "boolean" ? null : `${f.label}: yes or no`;
  if (f.kind === "choice") return typeof v === "string" && Object.hasOwn(f.options, v) ? null : `${f.label}: choose one`;
  if (f.kind === "number") return typeof v === "number" && Number.isInteger(v) && v >= f.min && v <= f.max ? null : `${f.label}: a whole number from ${f.min} to ${f.max}`;
  if (typeof v !== "string" || v.length < f.min || v.length > f.max || /\p{Cc}/u.test(v)) return `${f.label}: ${f.min ? `${f.min}-` : "at most "}${f.max} characters, on one line`;
  return f.pattern && !f.pattern.test(v) ? `${f.label}: ${f.wrong ?? "not valid"}` : null;
}

export function marketWords(key: MarketKey, v: unknown): string {
  const f: Field = MARKET_FIELDS[key];
  if (f.kind === "yes_no") return v ? "Yes" : "No";
  if (f.kind === "choice") return f.options[String(v)] ?? String(v);
  if (f.kind === "number") return `${String(v)} ${f.unit}`;
  return String(v ?? "") || "None";
}
