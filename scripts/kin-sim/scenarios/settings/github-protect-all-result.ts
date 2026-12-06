import { answer, settings, tap } from "./fixtures.ts";
import { githubWatching, openGitHub, protectiveRepos } from "./github-fixtures.ts";

export default settings({
  name: "github-protect-all-result",
  title: "GitHub: the simulator acknowledges two protected repositories",
  page: "connections",
  covers: ["web.settings-connections-github.banner-default", "phone.github.guard-notice"],
  rules: [
    githubWatching(2, null, 2),
    protectiveRepos,
    answer("kin.github.guard.set", { changed: 2, failed: [] }),
  ],
  steps: [openGitHub, tap("Protect all")],
  text: "Protected 2 repos.",
  phone: "Old Connections link → GitHub → Protect all",
});
