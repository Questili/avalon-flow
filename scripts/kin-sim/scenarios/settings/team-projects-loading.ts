import { held, settings, skeleton, tap } from "./fixtures.ts";

export default settings({
  name: "team-projects-loading",
  title: "Teammate: projects are still loading",
  page: "team",
  covers: ["web.settings-team.loading-view-null"],
  rules: [held("kin.work.projects")],
  steps: [tap("Open Zoya Sheikh"), skeleton("Projects")],
  phone: "Settings → Team → Zoya Sheikh → Projects",
});
