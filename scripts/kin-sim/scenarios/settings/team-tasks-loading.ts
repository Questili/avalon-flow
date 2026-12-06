import { held, settings, skeleton } from "./fixtures.ts";
import { openZoya } from "./team-github-fixture.ts";

export default settings({
  name: "team-tasks-loading",
  title: "Teammate: open tasks are still loading",
  page: "team",
  covers: ["web.settings-team.loading-held-null"],
  rules: [held("kin.work.list")],
  steps: [openZoya, skeleton("Tasks")],
});
