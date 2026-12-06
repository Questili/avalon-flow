import { replace } from "./list-variants.ts";
import dialog from "./new-agent-dialog.ts";
import type { SimScenario } from "./types.local.ts";

export default {
  ...dialog,
  id: "other.new-agent.first-run",
  title: "New agent: the company's first agent asks what it sells",
  covers: ["web.new-edit-agent-dialog.first-run-firstagent"],
  rules: [replace("kin.leads.list", { leads: [] })],
  settle: { text: "What does your company sell, and to whom?" },
} satisfies SimScenario;
