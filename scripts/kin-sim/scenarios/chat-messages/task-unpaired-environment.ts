import { ThreadId } from "@t3tools/contracts";
import { backlogScene } from "./fixtures.ts";
import { task } from "./group-expanded.ts";

const notice = "That thread is on an environment this browser doesn't know.";

export default backlogScene("task-unpaired-environment", "A task from an unpaired environment", {
  covers: [
    "web.chat-cards.variant-task-unknownenvironment",
    "web.message-rows.variant-hascard-onpage",
  ],
  messages: [{ body: "" }],
  cards: [
    {
      row: 0,
      widget: {
        type: "task",
        state: {
          ...task("sim-print-cutover", "Prepare the cover proof handoff", "done"),
          threadId: ThreadId.make("sim-print-cutover-thread"),
        },
      },
    },
  ],
  settle: { text: notice },
});
