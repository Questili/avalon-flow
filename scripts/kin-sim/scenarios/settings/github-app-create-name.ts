import { settings, answer } from "./fixtures.ts";
import { createApp, githubMayCreateApp, openGitHub } from "./github-fixtures.ts";

export default settings({
  name: "github-app-create-name",
  title: "GitHub: choose an invented App name before continuing",
  page: "connections",
  covers: [],
  rules: [
    githubMayCreateApp,
    answer("kin.github.app.create", { name: "Ambermill Paper Desk", path: "/fixture-paper-app" }),
  ],
  steps: [openGitHub, createApp],
  text: "App name",
});
