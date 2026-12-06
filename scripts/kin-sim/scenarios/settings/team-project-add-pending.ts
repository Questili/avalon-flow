import { held, scroll, settings, tap } from "./fixtures.ts";

export default settings({
  name: "team-project-add-pending",
  title: "Teammate: adding a project has not answered",
  page: "team",
  covers: [
    "web.settings-team.pending-kin-teammate-projects-add",
    "web.settings-team.pending-kin-teammate-projects-remove",
  ],
  rules: [held("kin.work.projectPeople")],
  steps: [
    tap("Open Zoya Sheikh"),
    tap("Add to a project"),
    tap("Orbit Dental care retainer"),
    scroll('css=section[aria-label="Projects"] button:text-is("Add to a project"):disabled'),
  ],
});
