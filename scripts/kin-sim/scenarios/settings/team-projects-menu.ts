import { scroll, settings, tap } from "./fixtures.ts";

export default settings({
  name: "team-projects-menu",
  title: "Teammate: choose a project to add",
  page: "team",
  covers: ["web.settings-team.menu"],
  steps: [
    tap("Open Zoya Sheikh"),
    tap("Add to a project"),
    scroll("css=[role=menu] [role=menuitem] >> nth=0"),
  ],
  phone: "Settings → Team → Zoya Sheikh → Projects → Add to a project",
});
