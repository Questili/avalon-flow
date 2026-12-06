import { held, scroll, settings, tap } from "./fixtures.ts";

export default settings({
  name: "agents-default-model-pending",
  title: "Agents: new-agent model preference is still saving",
  page: "agents",
  covers: ["web.settings-agents-defaults.pending-3"],
  rules: [held("kin.agents.defaults.set")],
  steps: [
    tap("Choose what new agents run on"),
    tap("Save model"),
    scroll("css=[role=dialog] button[type=submit]:disabled"),
  ],
});
