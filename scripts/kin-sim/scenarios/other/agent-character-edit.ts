import { otherWebProof } from "./proof-expectations.ts";
import { agentOpen } from "./agent-page.ts";
import type { SimScenario } from "./types.local.ts";

export default {
  id: "other.agent-page.edit-character",
  webProof: otherWebProof("other.agent-page.edit-character"),
  title: "Finance's character edit: authority does not change",
  covers: ["web.agent-page.variant-cansave-props-retired"],
  as: "owner",
  open: agentOpen,
  steps: [{ do: "tap", target: "Edit" }],
  settle: { text: "Save character" },
} satisfies SimScenario;
