import { newMenu, phoneNew } from "./new-menu.ts";
import type { SimScenario } from "./types.local.ts";

export default {
  id: "other.new-agent.dialog",
  title: "New agent: creation form on an existing team",
  covers: [
    "web.new-edit-agent-dialog.dialog",
    "web.new-edit-agent-dialog.dialog-2",
    "web.new-edit-agent-dialog.loading-lead-null",
  ],
  as: "owner",
  open: { web: "/kin", phone: `${phoneNew}, then New agent` },
  steps: [
    { do: "tap", target: newMenu },
    { do: "tap", target: "New agent" },
  ],
  settle: { text: "An agent owns one area of the company. You chat with it like a colleague." },
} satisfies SimScenario;
