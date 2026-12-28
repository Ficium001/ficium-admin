/** What a request about a bank asks for, in one line. */
import type { ChangeRequest } from "./api";

export const day = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { dateStyle: "medium" });
export const describe = (r: ChangeRequest) =>
  r.op === "institution.provision" ? `Create ${r.target_label}`
  : r.op === "holidays.set" ? `Public holidays: ${r.target_label}`
  : r.op === "market.set" ? `Yearly cost wording: ${r.target_label}`
  : r.op === "institution.invite_admin" ? `Invite an admin to ${r.target_label}`
  : r.op === "institution.approve" ? `Approve ${r.target_label}`
  : r.op === "institution.suspend" ? `Suspend ${r.target_label}`
  : r.op === "institution.set_bid_disclosure" ? `${r.target_label.split(":")[0]} bids ${r.args.bid_disclosure === "anonymous" ? "anonymously" : "with its name"}`
  : r.op === "institution.set_answer_days" ? `${r.target_label.split(":")[0]} gets ${String(r.args.answer_days)} working days to answer a client`
  : r.op === "institution.set_anonymous_bids" ? `Switch anonymous bids ${r.args.allowed ? "on" : "off"} for every bank`
  : r.op === "institution.move_to_own_realm" ? `Own sign-in for ${r.target_label}`
  : r.op === "institution.set_products" ? `Products for ${r.target_label}`
  : r.op === "four_eyes.lock" ? `Lock four-eyes on: ${r.target_label.split(":")[0]}, ${String(r.args.category)}`
  : r.op === "four_eyes.unlock" ? `Unlock four-eyes: ${r.target_label.split(":")[0]}, ${String(r.args.category)}`
  : `${r.target_label} → ${String(r.args.status)} (${String(r.args.plan_tier ?? "standard")})${r.args.valid_to ? ` until ${day(String(r.args.valid_to))}` : ""}`;
