import type { SimScenario } from "../../types.ts";

export default {
  id: "settings.phone-settings-settle-menu",
  title: "Phone: choose how long before a chat settles",
  as: "owner",
  open: { phone: "Settings → Settle chats after → open choices" },
  covers: ["phone.settings.settle.menu"],
  settle: "idle",
} satisfies SimScenario;
