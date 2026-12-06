import { KinAgentId, KinWakeupId } from "@t3tools/contracts";
import { backlogScene } from "./fixtures.ts";

const sourceWakeupId = KinWakeupId.make("sim-proof-pickup-ledger");
export default backlogScene(
  "reply-footer-standalone",
  "A multi-bubble reply has one receipt below it",
  {
    covers: ["web.message-rows.variant-props-standalone"],
    messages: [
      { sourceWakeupId, body: "The printer agreed to hold the studio’s proofs." },
      {
        sourceWakeupId,
        body: "I moved the pickup to Thursday.",
        turnChanges: {
          count: 1,
          more: 0,
          items: [
            {
              key: "W-2",
              kind: "task",
              title: "Collect the cover proofs",
              what: "moved to Thursday",
              change: { agentId: KinAgentId.make("sim-studio-receipt"), seq: 1 },
              undoable: false,
              undone: false,
            },
          ],
        },
      },
    ],
    settle: { text: "Changed W-2" },
  },
);
