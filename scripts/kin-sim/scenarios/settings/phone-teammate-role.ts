import type { SimScenario } from "../../types.ts";

export default {
  id: "settings.phone-teammate-role",
  title: "Phone: confirm making Zoya a co-owner",
  as: "owner",
  open: { phone: "Settings → Team → Zoya Sheikh → Access → Co-owner" },
  covers: ["phone.teammate.role-confirm"],
  settle: { text: "Make Zoya Sheikh a co-owner?" },
} satisfies SimScenario;
