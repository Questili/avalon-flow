import { settings, type } from "./fixtures.ts";
import { appRepos, chooseAppRepos, githubAccount, openGitHub } from "./github-fixtures.ts";

export default settings({
  name: "github-app-repos-no-match",
  title: "GitHub: repo search has no matches",
  page: "connections",
  covers: ["web.settings-connections-github.empty-shown-length-0"],
  rules: [githubAccount, appRepos],
  steps: [openGitHub, chooseAppRepos, type("Find a repo", "missing-plaster")],
  text: "No watched repo matches.",
});
