import { KinDiscussionId } from "@t3tools/contracts";
import { backlogScene, phone, web } from "./fixtures.ts";

const discussionId = KinDiscussionId.make("TD-917");
const floorRunId = "sim-collection-floor";

export default backlogScene(
  "team-discussion-open",
  "The Team room shows a conversation still in progress",
  {
    chat: "team",
    covers: [
      ...web("row", "fold:open"),
      ...web("message", "discussion-open"),
      ...phone("message.fold-line"),
    ],
    messages: [
      {
        body: "Will the printer hold the studio’s proofs until four?",
        intent: "question",
        floorRunId,
        discussionId,
        discussionOpen: true,
      },
      {
        by: "finance",
        body: "The counter can hold the proofs. I’m checking the receipt.",
        intent: "evidence",
        floorRunId,
        discussionId,
        discussionOpen: true,
      },
    ],
    settle: { text: "are still talking it over" },
  },
);
