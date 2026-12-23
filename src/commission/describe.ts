import { shortModel, type ModelLike } from "../../api/_lib/fee-model";
import type { ChangeRequest } from "./api";

export const day = (iso: string) => new Date(`${iso.slice(0, 10)}T00:00:00`).toLocaleDateString("en-GB", { dateStyle: "medium" });
/** What a commission request asks for, in one line. */
export const describe = (r: ChangeRequest) =>
  r.op === "commission.set"
    ? `${r.target_label}: ${shortModel(r.args as ModelLike)} from ${day(String(r.args.effective_from))}`
    : `End ${r.target_label} from ${day(String(r.args.ended_on))}`;
