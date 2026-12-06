import { failed, settings } from "./fixtures.ts";

export default settings({
  name: "github-status-failed",
  title: "GitHub: could not load the connection",
  page: "connections",
  covers: ["web.settings-connections-github.failed-asyncresult-isfailure-result"],
  rules: [failed("kin.github.connect.status")],
  text: "Couldn't load your GitHub connection",
});
