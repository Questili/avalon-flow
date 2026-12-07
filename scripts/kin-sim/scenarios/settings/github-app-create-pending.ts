import { settings, held } from "./fixtures.ts";
import { createApp, githubMayCreateApp, openGitHub } from "./github-fixtures.ts";

export default settings({
  name: "github-app-create-pending",
  title: "GitHub: preparing the new App dialog",
  page: "connections",
  covers: [
    "web.settings-connections-github.variant-view-cancreate-forgetting-null-props-install-null",
    "web.settings-connections-github.variant-view-cancreate",
    "web.settings-connections-github.dialog",
  ],
  rules: [githubMayCreateApp, held("kin.github.app.create")],
  steps: [openGitHub, createApp],
  text: "Getting GitHub ready…",
});
