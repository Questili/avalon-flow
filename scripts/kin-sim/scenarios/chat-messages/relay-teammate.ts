import { KinAgentId, KinPersonId } from "@t3tools/contracts";
import { backlogScene, phone, web } from "./fixtures.ts";

export default backlogScene("relay-teammate", "A relay names whose words the agent passed on", {
  as: "teammate",
  covers: [...web("row", "relay:via-person"), ...phone("message.relay")],
  messages: [
    {
      body: "Can you cover the second pickup? I have the first one.",
      relay: {
        kind: "sent_by",
        agentId: KinAgentId.make("sim-relay-agent"),
        personId: KinPersonId.make("kin-default-owner"),
        personName: "Rhea Kapoor",
        afterReading: "After reading the printer’s collection note.",
      },
    },
  ],
  settle: { text: "Sent by Rhea Kapoor" },
});
