import { ThreadId } from "@t3tools/contracts";
import { backlogScene } from "./fixtures.ts";
import { task } from "./group-expanded.ts";

const title = "Package the cover print proofs";
const state = {
  ...task("sim-proof-pack", title, "waiting"),
  threadId: ThreadId.make("sim-proof-pack-thread"),
};
export default backlogScene(
  "task-thread-unknown",
  "A task names a host the browser has not paired",
  {
    covers: ["web.card-group-in-chat.variant-task-unknownenvironment"],
    messages: [{ body: "" }],
    cards: [{ row: 0, widget: { type: "task", state } }],
    settle: { text: "That thread is on an environment this browser doesn't know." },
  },
);
