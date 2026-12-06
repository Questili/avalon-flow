import { KinDiscussionId } from "@t3tools/contracts";
import { backlogScene, web } from "./fixtures.ts";

const discussionId = KinDiscussionId.make("TD-918");
const floorRunId = "sim-swatch-floor";

export default backlogScene(
  "team-discussion-closed",
  "A finished discussion keeps its decision in the fold",
  {
    chat: "team",
    covers: web("message", "discussion-closed", "intent:decision"),
    messages: [
      {
        body: "Matte stock is available for this printing.",
        floorRunId,
        discussionId,
        discussionOpen: false,
      },
      {
        by: "finance",
        body: "Use the matte stock for the first run.",
        intent: "decision",
        floorRunId,
        discussionId,
        discussionOpen: false,
      },
    ],
    settle: { text: "talked it over" },
  },
);
