/**
 * Staff login shapes shared by the Team page and the Keycloak staff realm
 * (_lib/keycloak-staff.ts). ficium-auth, which used to own these logins, retired on
 * 11 Dec 2026 (ADR 0008): staff accounts live only in Keycloak's ficium-staff realm.
 */
export class StaffLoginError extends Error {
  constructor(public status: 400 | 403 | 404 | 409 | 429 | 502, message: string) { super(message); }
}

export type ProvisionResult = { status: "created" | "resent" | "existing"; email_sent: boolean };
export type ResetResult = { status: "reset"; email_sent: boolean };
export type StaffAccount = {
  email: string; username: string; activated: boolean; mfa_enabled: boolean;
  locked: boolean; active: boolean; last_login_at: string | null;
};
