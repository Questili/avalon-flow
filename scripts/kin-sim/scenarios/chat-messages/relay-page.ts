import { KinAgentId } from "@t3tools/contracts";
import { backlogScene, web } from "./fixtures.ts";

const title = "Front desk handoff";
export default backlogScene("relay-page", "A structured relayed question stays open as a page", {
  covers: [
    ...web("row", "relay:page-shape"),
    "web.message-rows.loading-row-discussionid-null-kinpageshape-body-page",
  ],
  messages: [
    {
      by: "system",
      relay: { kind: "reply_from", agentId: KinAgentId.make("sim-studio-relay") },
      body: `## ${title}\n\n- Keep one signed proof at the desk.\n- Leave the sample envelope unsealed.\n\nShould we set aside a sample for Friday?`,
    },
  ],
  settle: { text: "Should we set aside a sample for Friday?" },
});
