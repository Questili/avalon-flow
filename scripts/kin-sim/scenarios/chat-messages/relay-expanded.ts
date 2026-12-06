import { KinAgentId } from "@t3tools/contracts";
import { backlogScene } from "./fixtures.ts";

const cue = "The workshop has enough stock.";
const rest = "Leave one matte proof in the sample drawer.";
export default backlogScene(
  "relay-expanded",
  "Opening a relayed reply shows more than its lead line",
  {
    covers: ["web.message-rows.variant-expanded"],
    messages: [
      {
        by: "system",
        relay: { kind: "reply_from", agentId: KinAgentId.make("sim-workshop-relay") },
        body: `${cue}\n\n${rest}`,
      },
    ],
    steps: [{ do: "tap", target: `Another agent replied ${cue}` }],
    settle: { text: rest },
  },
);
