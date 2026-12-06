import { held, scroll, settings, tap } from "./fixtures.ts";
import { openGithubName, openZoya, teamGithubProfile } from "./team-github-fixture.ts";

export default settings({
  name: "team-github-remove-pending",
  title: "Teammate: removing the GitHub username is still pending",
  page: "team",
  covers: ["web.team-row-github-status.pending-kin-github-login-remove"],
  setup: teamGithubProfile(false, [held("kin.people.setGithubLogin")]),
  steps: [
    openZoya,
    openGithubName,
    tap('css=[role=dialog]:has-text("Save username") button:text-is("Remove")'),
    tap('css=[role=alertdialog] button:text-is("Remove")'),
    scroll('css=[role=dialog] button:text-is("Remove"):disabled'),
  ],
  text: "Saving…",
});
