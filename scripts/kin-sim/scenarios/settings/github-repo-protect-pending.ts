import { held, scroll, settings, tap } from "./fixtures.ts";
import { githubWatching, openGitHub, openRepos, protectiveRepos } from "./github-fixtures.ts";

export default settings({
  name: "github-repo-protect-pending",
  title: "GitHub: protecting one repo is still pending",
  page: "connections",
  covers: ["web.settings-connections-github.pending-7"],
  rules: [githubWatching(2, null, 2), protectiveRepos, held("kin.github.guard.set")],
  steps: [
    openGitHub,
    openRepos(2),
    tap('css=button:text-is("Protect") >> nth=0'),
    scroll('css=button:text-is("Protect"):disabled >> nth=0'),
  ],
});
