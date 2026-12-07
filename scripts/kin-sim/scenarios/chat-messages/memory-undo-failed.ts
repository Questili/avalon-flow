import {
  KIN_MEMORY_CHANGES_CARD,
  KinAgentId,
  KinMemoryItemId,
  type KinMemoryChangeCard,
} from "@t3tools/contracts";
import { backlogScene, chatError } from "./fixtures.ts";

const title = "Use matte paper for the proof";
const error = "This note changed again. Open Memory to review the latest version.";

export default backlogScene(
  "memory-undo-failed",
  "One memory undo is recorded, another needs retry",
  {
    covers: [
      "web.chat-cards.failed-asyncresult-isfailure-result-3",
      "web.chat-cards.status-item-undo-undone",
      "web.chat-cards.pending-kin-retry",
    ],
    messages: [{ body: "" }],
    cards: [
      {
        row: 0,
        widget: {
          type: KIN_MEMORY_CHANGES_CARD,
          state: {
            agentId: KinAgentId.make("sim-paper-studio"),
            wakeupId: "sim-print-pickup",
            branch: "sim/print-pickup",
            base: "sim-first-note",
            commit: "sim-later-note",
            more: 0,
            items: [
              {
                itemId: KinMemoryItemId.make("sim-cover-colour"),
                path: "studio/cover-colour.md",
                title: "Old cover colour",
                change: "updated",
                undo: "undone",
              },
              {
                itemId: KinMemoryItemId.make("sim-proof-paper"),
                path: "studio/proof-paper.md",
                title,
                change: "created",
                undo: null,
              },
            ],
          } satisfies KinMemoryChangeCard,
        },
      },
    ],
    rules: [chatError("memory-undo-refused", "kin.memory.undo", "not_allowed", error)],
    steps: [{ do: "tap", target: `Undo: Remembered: ${title}` }],
    settle: { text: error },
  },
);
