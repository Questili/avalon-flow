import { settings } from "./fixtures.ts";
import { githubWatching, openGitHub } from "./github-fixtures.ts";

export default settings({
  name: "github-watch-unprotected",
  title: "GitHub: watched repo protection needs attention",
  page: "connections",
  covers: ["web.settings-connections-github.variant-watch-open-0-0"],
  rules: [githubWatching(1, null, 1)],
  steps: [openGitHub],
  text: "1 watched repo has a main branch that isn't closed to Avalon Flow's App.",
});
