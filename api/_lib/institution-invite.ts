/**
 * Bank-admin invitations. portal-api owns bank logins (Keycloak, ADR 0008): after its
 * command commits it emails each new admin their set-password link and reports what
 * happened as { identity: "keycloak", invites: [...] }. This turns that report into
 * what the admin site shows. This app never sees a link or a password.
 */
export type SentInvite = { email: string } & ({ email_sent: boolean } | { error: string });

export function invitesSentByPortal(result: unknown): SentInvite[] {
  const r = result as { identity?: unknown; invites?: unknown } | null;
  const list = Array.isArray(r?.invites) ? r.invites : [];
  return list.map((i: { email?: unknown; email_sent?: unknown; error?: unknown }) => {
    const email = String(i?.email ?? "");
    return i?.email_sent === true ? { email, email_sent: true }
      : { email, error: typeof i?.error === "string" ? `the email could not be sent (${i.error}). Re-send it` : "the email could not be sent. Re-send it" };
  });
}
