import { KinAgentId, KinDiscussionId } from "@t3tools/contracts";
import { backlogScene, web } from "./fixtures.ts";

const finance = KinAgentId.make("sim-finance-relay");

export default backlogScene(
  "relay-discussion",
  "A relayed decision keeps a link to its discussion",
  {
    covers: [...web("row", "relay:discussion-outcome", "relay:reply-from", "relay:sent-by-agent")],
    messages: [
      {
        by: "system",
        body: "Please check whether the printer can hold the pickup until four.",
        relay: { kind: "sent_by", agentId: finance },
      },
      {
        by: "system",
        body: "The team agreed to collect the proofs at four.\nDone: the studio booked the counter.",
        discussionId: KinDiscussionId.make("TD-917"),
        discussionOpen: false,
        relay: { kind: "reply_from", agentId: finance },
      },
    ],
    settle: { text: "See how they got there" },
  },
);
