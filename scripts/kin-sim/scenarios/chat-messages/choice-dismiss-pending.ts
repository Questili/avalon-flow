import { hostedScenario } from "../../agent-tapes/scenario.ts";
import { hold } from "./fixtures.ts";

const target = "Dismiss this question without choosing";
export default hostedScenario(import.meta.url, "launch-choice", {
  id: "chat-messages.choice-dismiss-pending",
  title: "Dismissing a question while the host waits",
  covers: [
    "web.chat-cards.variant-dismissible-2",
    "web.chat-cards.pending-kin-choice-dismiss-copy-dismiss-2",
  ],
  rules: [hold("question-dismiss-pending", "kin.widgets.act")],
  steps: [{ do: "tap", target: `button:${target}` }],
  witness: { target: `button:${target}`, disabled: true, scroll: true },
  expectedRules: ["question-dismiss-pending"],
});
