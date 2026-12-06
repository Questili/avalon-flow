import type { SimScenario } from "../../types.ts";

export default {
  id: "settings.phone-settings-owner",
  title: "Phone: owner Settings includes Company",
  as: "owner",
  open: { phone: "Settings" },
  covers: [
    "phone.settings.you",
    "phone.settings.profile-row",
    "phone.settings.mailbox-row",
    "phone.settings.company-owner",
    "phone.team.entry",
  ],
  settle: { text: "Company" },
} satisfies SimScenario;
