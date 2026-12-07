import { held, scroll, settings, tap } from "./fixtures.ts";

export default settings({
  name: "team-member-remove-pending",
  title: "Teammate: access looks removed before the host answers",
  page: "team",
  covers: [],
  rules: [held("kin.people.removeAccess")],
  steps: [
    tap("Open Zoya Sheikh"),
    tap('css=[data-slot="kin-settings-row"]:has-text("Remove access") button:text-is("Remove")'),
    tap("Remove access"),
    scroll('css=button:text-is("Make a new link")'),
  ],
});
