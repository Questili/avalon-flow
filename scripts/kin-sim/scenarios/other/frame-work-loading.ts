import { otherWebProof } from "./proof-expectations.ts";
import { hang } from "./read-faults.ts";
import type { SimScenario } from "./types.local.ts";

export default {
  id: "other.kin-frame.no-chat",
  webStateProof: { kind: "ordinary-state" },
  webProof: otherWebProof("other.kin-frame.no-chat"),
  title: "Chats: no chat selected while the host's work snapshot is pending",
  covers: ["web.kin-page-frame.empty-no-chat-open"],
  as: "owner",
  open: {
    web: "/kin",
    phone: "Open Chats with no chat selected; the handset keeps the chats list on screen",
  },
  rules: [hang("kin.work.subscribe")],
  settle: { text: "Finance" },
} satisfies SimScenario;
