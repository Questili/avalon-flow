import { KinDiscussionId, KinMessageId } from "@t3tools/contracts";
import { backlogScene, phone, web } from "./fixtures.ts";

export default backlogScene(
  "system-open-links",
  "System lines keep links to the task and discussion",
  {
    covers: [...web("row", "system:discussion-link"), ...phone("message.system-open-chip")],
    messages: [
      {
        by: "system",
        messageId: KinMessageId.make("kin-assign-sim-paper-proofs"),
        body: "Rhea gave W-2 to the studio so the proofs can be collected.",
      },
      {
        by: "system",
        discussionId: KinDiscussionId.make("TD-917"),
        body: "Chief of staff brought the pickup question to the team.",
      },
    ],
    steps: [
      { do: "wait", target: "link:Open task" },
      { do: "wait", target: "link:Open the discussion" },
    ],
    settle: { text: "Chief of staff brought the pickup question to the team." },
  },
);
