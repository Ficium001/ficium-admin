/** What to tell the person who approved: was each administrator's invitation sent? */
import type { Invite } from "./api";

export const inviteText = (i: Invite) => {
  const who = i.email ? ` to ${i.email}` : " to the new admin";
  return "error" in i ? `The invitation${who} was not sent: ${i.error}`
    : i.email_sent ? `Invitation emailed${who}.` : `The login exists but the email${who} did not leave. Re-send it.`;
};
export const invitesText = (r: { invite: Invite; invites?: Invite[] }) => (r.invites ?? [r.invite]).map(inviteText).join(" ");
