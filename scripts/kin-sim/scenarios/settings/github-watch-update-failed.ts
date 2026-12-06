import { settings, failed, scroll, tap } from "./fixtures.ts";
import { githubWatching, githubRepos, openGitHub, openRepos } from "./github-fixtures.ts";

export default settings({
  name: "github-watch-update-failed",
  title: "GitHub: repo watch switch was refused",
  page: "connections",
  covers: ["web.settings-connections-github.banner-error-5"],
  rules: [githubWatching(2), githubRepos(2), failed("kin.github.repos.set")],
  steps: [
    openGitHub,
    openRepos(2),
    tap("Watch paper-catalogue/archive-edition-2"),
    scroll('css=[role=alert]:has-text("change that repo")'),
  ],
});
