import { otherWebProof } from "./proof-expectations.ts";
import type { SimScenario } from "./types.local.ts";

export default {
  id: "other.agent-face.live",
  webProof: otherWebProof("other.agent-face.live"),
  title: "Chat header: the agent uses its layered live avatar",
  covers: ["web.agent-face.variant-props-face-live"],
  as: "owner",
  open: {
    web: "/kin",
    phone: "Open Chief of staff in Chats and look at the avatar in the chat header",
  },
  steps: [{ do: "tap", target: "Chief of staff" }],
  settle: { text: "Chief of staff" },
} satisfies SimScenario;
