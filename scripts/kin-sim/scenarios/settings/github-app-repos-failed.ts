import { settings, failed } from "./fixtures.ts";
import { chooseAppRepos, githubAccount, openGitHub } from "./github-fixtures.ts";

export default settings({
  name: "github-app-repos-failed",
  title: "GitHub: could not load the App’s account repos",
  page: "connections",
  covers: ["web.settings-connections-github.failed-asyncresult-isfailure-result-2"],
  rules: [githubAccount, failed("kin.github.repos")],
  steps: [openGitHub, chooseAppRepos],
  text: "Couldn't load the repo list",
});
