import { settings, tap } from "./fixtures.ts";
import { unopenedInvite } from "./team-fixtures.ts";
export default settings({
  name: "team-invite-revoke-dialog",
  title: "Teammate: confirm before revoking an unopened invite",
  page: "team",
  covers: ["phone.teammate.revoke-confirm"],
  rules: [unopenedInvite],
  steps: [tap("Invited, not joined yet · 1"), tap("Open Wren Bell"), tap("Cancel invite")],
  text: "Cancel invite?",
  phone: "Settings → Team → Wren Bell → Invite link → Revoke",
});
