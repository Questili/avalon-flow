import { settings } from "./fixtures.ts";
import { openGithubName, openZoya, teamGithubProfile } from "./team-github-fixture.ts";

export default settings({
  name: "team-github-edit",
  title: "Teammate: edit their GitHub username",
  page: "team",
  covers: ["web.team-row-github-status.variant-allowed-props-editable-editing"],
  setup: teamGithubProfile(),
  steps: [openZoya, openGithubName],
  text: "Avalon Flow uses it to find their pull requests when they ask an agent to review them.",
});
