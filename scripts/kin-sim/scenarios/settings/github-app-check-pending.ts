import { held, scroll, settings, tap } from "./fixtures.ts";
import { githubCheckAgain, openGitHub } from "./github-fixtures.ts";

export default settings({
  name: "github-app-check-pending",
  title: "GitHub: checking a private App again is pending",
  page: "connections",
  covers: [
    "web.settings-connections-github.variant-row-checkagain-true",
    "web.settings-connections-github.pending",
  ],
  rules: [githubCheckAgain, held("kin.github.app.look")],
  steps: [openGitHub, tap("Check again"), scroll('css=button:text-is("Check again"):disabled')],
});
