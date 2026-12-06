import { settings } from "./fixtures.ts";
import { githubWatching, githubRepos, openGitHub, openRepos } from "./github-fixtures.ts";

export default settings({
  name: "github-repos-empty",
  title: "GitHub: nothing to watch yet",
  page: "connections",
  covers: [],
  rules: [githubWatching(0), githubRepos(0)],
  steps: [openGitHub, openRepos(0)],
  text: "No repos yet. Avalon Flow lists yours and your organisations' after its first look.",
});
