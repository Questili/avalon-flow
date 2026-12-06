import type { SimScenario } from "../../types.ts";

export default {
  id: "settings.phone-legal",
  title: "Phone: legal information",
  as: "owner",
  open: { phone: "Settings → This phone → About → Legal" },
  covers: ["phone.t3.legal.ready"],
  settle: "idle",
} satisfies SimScenario;
