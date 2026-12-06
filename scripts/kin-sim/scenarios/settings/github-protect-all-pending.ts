import { held, scroll, settings, tap } from "./fixtures.ts";
import { githubWatching, openGitHub, protectiveRepos } from "./github-fixtures.ts";

export default settings({
  name: "github-protect-all-pending",
  title: "GitHub: waiting to protect two repositories",
  page: "connections",
  covers: ["web.settings-connections-github.pending-6"],
  rules: [githubWatching(2, null, 2), protectiveRepos, held("kin.github.guard.set")],
  steps: [openGitHub, tap("Protect all"), scroll('css=button:text-is("Protect all"):disabled')],
});
