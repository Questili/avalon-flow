import type { SimScenario } from "../../types.ts";

export default {
  id: "settings.phone-connections-refused",
  title: "Phone: a legacy Connections link is owner-only",
  as: "teammate",
  open: { phone: "Follow the old route kin/:env/:org/connections as a teammate" },
  covers: ["phone.connections.not-allowed"],
  settle: "idle",
} satisfies SimScenario;
