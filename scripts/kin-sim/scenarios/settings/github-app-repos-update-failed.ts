import { settings, failed, scroll, tap } from "./fixtures.ts";
import { appRepos, chooseAppRepos, githubAccount, openGitHub } from "./github-fixtures.ts";

export default settings({
  name: "github-app-repos-update-failed",
  title: "GitHub: could not add the App to watched repos",
  page: "connections",
  covers: ["web.settings-connections-github.banner-error-4"],
  rules: [githubAccount, appRepos, failed("kin.github.app.repos.set")],
  steps: [
    openGitHub,
    chooseAppRepos,
    tap("Add all watched repos"),
    scroll('css=section[aria-label="Where the App is"] [role=alert]'),
  ],
});
