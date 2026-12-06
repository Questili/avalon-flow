import { settings, tap } from "./fixtures.ts";

export default settings({
  name: "agents-default-model-dialog",
  title: "Agents: choose the starting model for new agents",
  page: "agents",
  covers: ["web.settings-agents-defaults.variant-editing-base-null"],
  steps: [tap("Choose what new agents run on")],
  text: "Choose what new agents run on",
});
