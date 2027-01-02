import type { ChangeRow } from "../shared/ChangeTable";
import { money } from "../catalog/describe";
import type { Request, Rules, Status } from "./api";

export const STATUS: Record<Status, string> = { draft: "Being set up", live: "Open", paused: "Paused" };

/** Every rule in words, in the order somebody sets them. */
export const rulesInWords = (r: Rules, currency: string): [string, string | null][] => [
  ["Name", r.name], ["Time zone", r.timezone], ["Dial code", r.dial_code && `+${r.dial_code}`],
  ["Digits of a mobile number", r.mobile_lengths?.join(" or ") ?? null], ["Mobile numbers start with", r.mobile_starts.join(", ") || "Anything"],
  ["Example shown", r.mobile_example], ["Identity card is called", r.id_name],
  ["Ordinary monthly salary", r.ordinary_salary == null ? null : money(r.ordinary_salary, currency)],
];

/** Only what a request changes. */
export function changes(r: Request): ChangeRow[] {
  const before = rulesInWords(r.old_rules, r.currency), after = rulesInWords(r.new_rules, r.currency);
  return [{ field: "Status", before: STATUS[r.old_status], after: STATUS[r.new_status] },
    ...before.map(([field, b], i) => ({ field, before: b, after: after[i]![1] }))].filter((x) => x.before !== x.after);
}
export const title = (r: Request) =>
  r.new_status === r.old_status ? `Rules of ${r.name}` : r.new_status === "paused" ? `Pause ${r.name}` : r.old_status === "paused" ? `Reopen ${r.name}` : `Open ${r.name}`;
export function consequence(r: Request): string | undefined {
  if (r.new_status === "live" && r.old_status !== "live") return `People in ${r.name} can sign up and send requests as soon as this is approved. Check that its terms, privacy notice and banks are ready.`;
  if (r.new_status === "paused" && r.old_status !== "paused") return `Nobody new can sign up in ${r.name}, and its clients can't send new requests. Requests already sent go on.`;
  return r.new_rules.ordinary_salary !== r.old_rules.ordinary_salary ? "Scores compare incomes with the ordinary salary, so every client's score there can move." : undefined;
}
