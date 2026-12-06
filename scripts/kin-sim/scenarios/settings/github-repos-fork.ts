import { settings } from "./fixtures.ts";
import { githubRepos, githubWatching, openGitHub, openRepos } from "./github-fixtures.ts";

export default settings({
  name: "github-repos-fork",
  title: "GitHub: fork starts unwatched",
  page: "connections",
  covers: [
    "web.settings-connections-github.variant-repo-fork",
    "web.settings-connections-github.variant-repos-some-repo-repo-watched",
  ],
  rules: [githubWatching(0), githubRepos(1)],
  steps: [openGitHub, openRepos(0)],
  text: "Watch every repo",
});
