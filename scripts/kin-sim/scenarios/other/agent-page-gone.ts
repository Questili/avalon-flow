import { agentOpen } from "./agent-page.ts";
import type { SimScenario } from "../../types.ts";

export default {
  id: "other.agent-page.gone",
  title: "Agent page: a link to a missing agent",
  covers: ["web.agent-page.failed-kin-agent-page-loadfailed.gone"],
  as: "owner",
  open: { web: agentOpen.web },
  setup: async () => ({ routeValues: { financeAgentId: "sim-missing-agent" } }),
  settle: { text: "That isn't there any more." },
} satisfies SimScenario;
