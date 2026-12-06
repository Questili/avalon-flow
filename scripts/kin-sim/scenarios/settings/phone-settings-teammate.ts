import type { SimScenario } from "../../types.ts";

export default {
  id: "settings.phone-settings-teammate",
  title: "Phone: teammate Settings has no Company section",

  open: { phone: "Settings" },
  covers: ["phone.settings.company-hidden"],
  settle: { text: "Your mailboxes" },
  as: "teammate",
} satisfies SimScenario;
