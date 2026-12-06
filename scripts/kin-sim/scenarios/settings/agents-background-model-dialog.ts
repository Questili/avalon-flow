import { settings, tap } from "./fixtures.ts";

export default settings({
  name: "agents-background-model-dialog",
  title: "Agents: choose how models are selected for background checks",
  page: "agents",
  covers: ["web.settings-agents-defaults.loading-editing-managedby-undefined"],
  steps: [tap("Choose the model for background checks")],
  text: "Run background checks on",
});
