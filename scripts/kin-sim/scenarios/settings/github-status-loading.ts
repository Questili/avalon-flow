import { held, settings, skeleton } from "./fixtures.ts";

export default settings({
  name: "github-status-loading",
  title: "GitHub: connection read hangs",
  page: "connections",
  covers: ["web.settings-connections-github.loading-status-null-row-null"],
  rules: [held("kin.github.connect.status")],
  steps: [skeleton("GitHub")],
});
