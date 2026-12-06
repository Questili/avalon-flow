import type { SimScenario } from "../../types.ts";

export default {
  id: "settings.phone-teammate-remove",
  title: "Phone: confirm removing Zoya's access",
  as: "owner",
  open: { phone: "Settings → Team → Zoya Sheikh → Remove" },
  covers: ["phone.teammate.remove-confirm"],
  settle: { text: "Remove Zoya Sheikh's access?" },
} satisfies SimScenario;
