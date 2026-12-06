import { settings, held, scroll, tap } from "./fixtures.ts";
import { appRepos, chooseAppRepos, githubAccount, openGitHub } from "./github-fixtures.ts";

export default settings({
  name: "github-app-repos-update-pending",
  title: "GitHub: adding the App to watched repos is pending",
  page: "connections",
  covers: [
    "web.settings-connections-github.pending-3",
    "web.settings-connections-github.pending-4",
    "web.settings-connections-github.pending-5",
  ],
  rules: [githubAccount, appRepos, held("kin.github.app.repos.set")],
  steps: [
    openGitHub,
    chooseAppRepos,
    tap("Add all watched repos"),
    scroll(
      'css=[role=switch][aria-label="paper-catalogue/archive-edition-2: the App works here"]:is([disabled],[aria-disabled=true])',
    ),
  ],
});
