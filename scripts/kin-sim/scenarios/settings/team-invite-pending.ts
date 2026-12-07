import { held, scroll, settings, tap, type } from "./fixtures.ts";

export default settings({
  name: "team-invite-pending",
  title: "Team: invite is pending with place controls expanded",
  page: "team",
  covers: [
    "web.add-teammate-dialog.pending",
    "web.add-teammate-dialog.pending-kin-team-add-copy-submit",
    "web.add-teammate-dialog.pending-kin-team-add-copy-submit-2",
  ],
  rules: [held("kin.people.createInvite")],
  steps: [
    tap("Add teammate"),
    type("Their name", "Wren Bell"),
    tap('css=button[aria-expanded="false"]:has-text("More")'),
    tap("Make link"),
    scroll('css=button[type=submit][aria-busy=true]:has-text("Make link")'),
  ],
});
