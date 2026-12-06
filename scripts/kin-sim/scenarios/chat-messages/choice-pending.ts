import { hostedScenario } from "../../agent-tapes/scenario.ts";
import { hold, web } from "./fixtures.ts";

export default hostedScenario(import.meta.url, "launch-choice", {
  id: "chat-messages.choice-pending",
  title: "Question card while its first tap is pending",
  covers: [...web("card", "choice.tap-pending"), "web.chat-cards.pending-2"],
  rules: [hold("choice-tap-pending", "kin.widgets.act")],
  steps: [
    { do: "tap", target: "button:Monday" },
    { do: "wait", target: "busy:Monday" },
  ],
  witness: "busy:Monday",
  expectedRules: ["choice-tap-pending"],
});
