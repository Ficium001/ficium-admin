/** A setting's value in words. */
import type { Setting, Value } from "./api";

/** When providers see a client's item (Client information). */
export const STAGE_LABEL: Record<string, string> = {
  accepted: "After the client accepts", bid: "Once the bank has bid", posted: "As soon as it is posted",
};
export const show = (s: Pick<Setting, "type" | "unit">, v: Value) =>
  s.type === "boolean" ? (v ? "On" : "Off")
  : s.type === "string_list" ? (v as string[]).join(", ")
  : STAGE_LABEL[String(v)] && s.type === "string" ? STAGE_LABEL[String(v)]!
  : `${v}${s.unit ? ` ${s.unit}` : ""}`;
