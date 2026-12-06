import { held, scroll, settings, tap } from "./fixtures.ts";

export default settings({
  name: "team-device-link-pending",
  title: "Teammate: a new device link has not been issued",
  page: "team",
  covers: ["web.settings-team.pending", "web.settings-team.pending-kin-teammate-page-remove"],
  rules: [held("kin.people.createInvite")],
  steps: [
    tap("Open Zoya Sheikh"),
    tap("Link for another device"),
    scroll('css=button:text-is("Link for another device"):disabled'),
  ],
});
