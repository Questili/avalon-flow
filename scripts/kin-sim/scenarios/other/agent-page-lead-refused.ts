import { otherWebProof } from "./proof-expectations.ts";
import { agentOpen } from "./agent-page.ts";
import { replace } from "./list-variants.ts";
import type { SimScenario } from "./types.local.ts";

export default {
  id: "other.agent-page.lead-refused",
  webProof: otherWebProof("other.agent-page.lead-refused"),
  title: "Agent page: a project lead cannot see a private agent's details",
  covers: ["web.agent-page.loading-kin-agent-page-ownerlevelonly"],
  as: "lead",
  open: agentOpen,
  rules: [replace("kin.leads.list", { leads: [], contacts: [] })],
  settle: { text: "Only the owner and co-owners see this agent's details." },
} satisfies SimScenario;
