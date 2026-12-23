import { apiFetch } from "../auth/client";

export type Value = boolean | number | string | string[];
export type Setting = {
  key: string; value: Value; type: "boolean" | "integer" | "string" | "string_list";
  label: string; group: string; unit: string | null; min: number | null; max: number | null;
  safer: "lower" | "higher" | "true" | "false" | "first" | null; choices?: string[] | null; description: string;
  version: number; updated_at: string; updated_by: string | null;
};
export type Request = {
  id: string; key: string; new_value: Value; reason: string;
  status: "pending" | "approved" | "rejected" | "withdrawn" | "expired";
  maker: string; checker: string | null; decision_note: string | null; created_at: string; expires_at: string;
  decided_at: string | null; version: number; mine: boolean;
};
type Change = { id: number; changed_at: string; key: string; old_value: Value; new_value: Value;
  actor: string; reason: string | null; requested_by: string | null };
export type State = { actor: string; can: { change: boolean; approve: boolean };
  settings: Setting[]; requests: Request[]; history: Change[] };

// Shares the /api/kyc function file (12-function limit on the Vercel plan); see api/_lib/settings.ts.
async function call(init?: RequestInit): Promise<State> {
  const r = await apiFetch("/api/kyc?module=settings", { ...init, headers: { "Content-Type": "application/json" } });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(body.error ?? `Request failed (${r.status})`);
  return body as State;
}
const post = (b: Record<string, unknown>) => call({ method: "POST", body: JSON.stringify(b) });

/** Settings with a page of their own, not listed under App settings. */
export const CLIENT_INFORMATION = "Client information";

export const load = () => call();
/** Moving a setting away from its safe side needs a second admin. */
export function loosens(s: Setting, v: Value): boolean {
  if (s.safer === "lower") return Number(v) > Number(s.value);
  if (s.safer === "higher") return Number(v) < Number(s.value);
  if (s.safer === "true") return v === false && s.value === true;
  if (s.safer === "false") return v === true && s.value === false;
  // The list runs from safest to least safe.
  if (s.safer === "first") return (s.choices ?? []).indexOf(String(v)) > (s.choices ?? []).indexOf(String(s.value));
  return false;
}
export const save = (s: Setting, value: Value, reason: string) =>
  post({ op: loosens(s, value) ? "request" : "set", key: s.key, value, version: s.version, reason });
export const decide = (op: "approve" | "reject" | "withdraw", r: Request, note?: string) =>
  post({ op, id: r.id, version: r.version, ...(note ? { note } : {}) });
