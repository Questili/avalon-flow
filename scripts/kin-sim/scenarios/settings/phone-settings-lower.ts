import type { SimScenario } from "../../types.ts";

export default {
  id: "settings.phone-settings-lower",
  title: "Phone: personal preferences and This phone section",
  as: "owner",
  open: { phone: "Settings → scroll to Quiet hours, Settle chats, Briefs and This phone" },
  covers: [
    "phone.settings.quiet-hours",
    "phone.settings.quiet.rows",
    "phone.settings.settle-rows",
    "phone.settings.briefs",
    "phone.settings.this-phone",
  ],
  settle: "idle",
} satisfies SimScenario;
