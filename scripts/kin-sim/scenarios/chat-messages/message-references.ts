import { KinAgentId } from "@t3tools/contracts";
import { backlogScene, phone, web } from "./fixtures.ts";

export default backlogScene(
  "message-references",
  "A quoted document section and a reply’s change receipt",
  {
    covers: [
      ...web("message", "refs", "turn-receipt"),
      "web.message-rows.empty-buttons-length-0-receipt-null.one",
      ...phone("message.refs", "message.reply-footer"),
    ],
    messages: [
      {
        by: "viewer",
        body: "What date did we put on the pickup plan?",
        refs: [
          {
            _tag: "doc",
            key: "D-7",
            version: 1,
            section: "pickup",
            title: "Print handoff brief",
            sectionTitle: "Collection and signing",
          },
        ],
      },
      {
        body: "Moved the pickup to Thursday so the clinic has a morning to review the proof.",
        turnChanges: {
          count: 1,
          more: 0,
          items: [
            {
              key: "W-2",
              kind: "task",
              title: "Collect proofs",
              what: "moved to Thursday",
              change: { agentId: KinAgentId.make("sim-receipt-agent"), seq: 1 },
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
