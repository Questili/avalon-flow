import { KinAskId, KinPersonId } from "@t3tools/contracts";
import { backlogScene, hold } from "./fixtures.ts";

const line = "I left you a private question about the cover proofs.";
export default backlogScene(
  "ask-in-place-loading",
  "The question’s public pointer while its card is loading",
  {
    covers: ["web.message-rows.variant-card-kind-card"],
    messages: [
      {
        body: line,
        askRef: {
          askId: KinAskId.make("sim-held-paper-question"),
          personId: KinPersonId.make("kin-default-owner"),
        },
      },
    ],
    rules: [hold("paper-question-read-hung", "kin.asks.get")],
    steps: [
      { do: "wait", target: line },
      { do: "wait", target: "rule:paper-question-read-hung" },
    ],
    settle: { text: line },
  },
);
