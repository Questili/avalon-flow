import { KinMessageId } from "@t3tools/contracts";
import { backlogScene, phone, web } from "./fixtures.ts";

const scene = backlogScene("reply-failed", "Reply stopped before arriving; the writer can retry", {
  covers: [
    ...web("row", "system:retry"),
    ...phone("message.system-author", "message.system-line", "message.system-retry"),
  ],
  messages: [
    { by: "viewer", body: "Can someone tell Mockup Press that we can pick up at four?" },
    {
      by: "system",
      body: "Chief of staff stopped before sending a reply.",
      messageId: KinMessageId.make("kin-no-reply:sim-chief"),
    },
  ],
  steps: [{ do: "wait", target: "button:Retry" }],
  settle: { text: "Chief of staff stopped before sending a reply." },
});

export default scene;
