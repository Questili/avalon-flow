import { settings, scroll } from "./fixtures.ts";
import { openZoya, teamGithubProfile } from "./team-github-fixture.ts";

export default settings({
  name: "team-github-awaiting-confirmation",
  title: "Teammate: their proposed GitHub username still needs confirmation",
  page: "team",
  covers: [
    "web.team-row-github-status.loading-pending",
    "web.team-row-github-status.loading-pending-allowed-props-editable-props-confirmpending-",
  ],
  setup: teamGithubProfile(true),
  steps: [
    openZoya,
    scroll(
      'css=[data-slot="kin-settings-row"]:has-text("GitHub username") button:text-is("Confirm")',
    ),
  ],
});
