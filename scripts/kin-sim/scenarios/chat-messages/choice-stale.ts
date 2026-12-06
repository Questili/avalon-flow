import { hostedScenario } from "../../agent-tapes/scenario.ts";
import { chatError, web } from "./fixtures.ts";

export default hostedScenario(import.meta.url, "launch-choice", {
  id: "chat-messages.choice-stale",
  title: "The host would not act on a card that changed",
  covers: web("card", "choice.stale-changed"),
  rules: [
    chatError(
      "choice-revision-changed",
      "kin.widgets.act",
      "widget_changed",
      "This card changed or was answered. Look at it again.",
    ),
  ],
  steps: [{ do: "tap", target: "button:Monday" }],
  witness: "contains:This question is already settled.",
  expectedRules: ["choice-revision-changed"],
});
