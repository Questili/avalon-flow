import { settings, failed, scroll } from "./fixtures.ts";
import { createApp, githubMayCreateApp, openGitHub } from "./github-fixtures.ts";

export default settings({
  name: "github-app-create-failed",
  title: "GitHub: could not prepare a new App",
  page: "connections",
  covers: [
    "web.settings-connections-github.failed-problem-null",
    "web.settings-connections-github.banner-error-3",
  ],
  rules: [githubMayCreateApp, failed("kin.github.app.create")],
  steps: [openGitHub, createApp, scroll("css=[role=dialog] [role=alert]")],
});
