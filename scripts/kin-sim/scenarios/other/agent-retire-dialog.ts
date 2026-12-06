import { agentOpen } from "./agent-page.ts";
import type { SimScenario } from "./types.local.ts";

export default {
  id: "other.agent-retire.confirm",
  title: "Agent page: confirm retiring Finance",
  covers: ["web.agent-retire-restore.dialog"],
  as: "owner",
  open: agentOpen,
  steps: [{ do: "tap", target: "Retire agent" }],
  settle: { text: "Retire Finance?" },
} satisfies SimScenario;
