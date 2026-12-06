import { settings, tap } from "./fixtures.ts";
import { openGithubName, openZoya, teamGithubProfile } from "./team-github-fixture.ts";

export default settings({
  name: "team-github-remove",
  title: "Teammate: confirm removal of their GitHub username",
  page: "team",
  covers: [],
  setup: teamGithubProfile(),
  steps: [
    openZoya,
    openGithubName,
    tap('css=[role=dialog]:has-text("Save username") button:text-is("Remove")'),
  ],
  text: "Remove the GitHub username?",
});
