import { settings, scroll } from "./fixtures.ts";
import { appRepos, chooseAppRepos, githubAccount, openGitHub } from "./github-fixtures.ts";

export default settings({
  name: "github-app-repos-search",
  title: "GitHub: choose from twelve watched repositories",
  page: "connections",
  covers: [
    "web.settings-connections-github.variant-row-pickable",
    "web.settings-connections-github.variant-picking-row-key",
    "web.settings-connections-github.many-mine-length-8",
  ],
  rules: [githubAccount, appRepos],
  steps: [openGitHub, chooseAppRepos, scroll("paper-catalogue/archive-edition-2")],
});
