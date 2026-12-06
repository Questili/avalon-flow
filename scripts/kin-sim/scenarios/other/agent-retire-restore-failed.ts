import retired from "./agent-page-retired.ts";
import { readFault } from "./read-faults.ts";
import type { SimScenario } from "./types.local.ts";

export default {
  ...retired,
  id: "other.agent-retire.restore-refused",
  title: "Retired agent: the restore is refused",
  covers: ["web.agent-retire-restore.failed-asyncresult-isfailure-result-squashatomcommandfailure"],
  async setup(sim) {
    await retired.setup(sim);
    await sim.addRule(readFault("kin.lead.restore", "refused"));
  },
  steps: [{ do: "tap", target: "Restore Finance" }],
  settle: { text: "Only the person who set up this agent can restore it." },
} satisfies SimScenario;
