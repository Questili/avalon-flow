import { scroll, settings, tap } from "./fixtures.ts";

export default settings({
  name: "agents-background-model-chosen",
  title: "Agents: the model menu appears when using a different model for background checks",
  page: "agents",
  covers: ["web.settings-agents-defaults.variant-one-value-chosen-choice-chosen"],
  steps: [
    tap("Choose the model for background checks"),
    tap('css=[role=dialog] label:has-text("Another model")'),
    scroll('css=[role=dialog] button[aria-label="Model"]'),
  ],
});
