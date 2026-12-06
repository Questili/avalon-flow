import { failed, settings } from "./fixtures.ts";
import { githubWatching, openGitHub, openRepos } from "./github-fixtures.ts";

export default settings({
  name: "github-repos-failed",
  title: "GitHub: repo picker failed while account stayed connected",
  page: "connections",
  covers: [
    "web.settings-connections-github.variant-props-page-true",
    "web.settings-connections-github.variant-status-watch-undefined",
    "web.settings-connections-github.variant-open",
    "web.settings-connections-github.failed-asyncresult-isfailure-result-3",
  ],
  rules: [githubWatching(2), failed("kin.github.repos")],
  steps: [openGitHub, openRepos(2)],
  text: "Couldn't load the repo list",
});
