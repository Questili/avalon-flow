import { settings, tap } from "./fixtures.ts";
import { unopenedInvite } from "./team-fixtures.ts";
export default settings({
  name: "team-invite-unopened",
  title: "Teammate: unopened link and the option to replace it",
  page: "team",
  covers: [
    "web.settings-team.loading-personid-null",
    "phone.teammate.invite-link",
    "phone.teammate.invite-section",
  ],
  rules: [unopenedInvite],
  steps: [tap("Invited, not joined yet · 1"), tap("Open Wren Bell")],
  text: "Make a new link",
  phone: "Settings → Team → Wren Bell",
});
