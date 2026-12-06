import { failed, scroll, settings, tap } from "./fixtures.ts";

export default settings({
  name: "team-project-remove-failed",
  title: "Teammate: could not remove an existing project assignment",
  page: "team",
  covers: ["web.settings-team.variant-row-removable"],
  rules: [failed("kin.work.projectPeople")],
  steps: [
    tap("Open Zoya Sheikh"),
    tap("Take them off Lumen Grove patient booking app"),
    scroll('css=section[aria-label="Projects"] [role=alert]'),
  ],
});
