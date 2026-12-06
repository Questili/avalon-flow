import { held, settings, skeleton } from "./fixtures.ts";

export default settings({
  name: "all-agents-checking",
  title: "Agents settings: stop state has not answered",
  page: "agents",
  covers: ["web.stop-all-agents.loading-row-tag-loading"],
  rules: [held("kin.org.get")],
  steps: [skeleton("All agents")],
  phone: "Settings → All agents",
});
