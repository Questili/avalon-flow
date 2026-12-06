import { held, scroll, settings, tap } from "./fixtures.ts";

export default settings({
  name: "agents-background-model-pending",
  title: "Agents: saving the background check preference is pending",
  page: "agents",
  covers: ["web.settings-agents-defaults.pending"],
  rules: [held("server.updateSettings")],
  steps: [
    tap("Choose the model for background checks"),
    tap('css=[role=dialog] label:has-text("Each agent\'s own model")'),
    tap("Save model"),
    scroll("css=[role=dialog] button[type=submit]:disabled"),
  ],
});
