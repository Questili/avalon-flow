import type { SimScenario } from "../../types.ts";
import { held } from "./fixtures.ts";

export default {
  id: "settings.phone-mailbox-loading",
  title: "Phone: teammate mailbox read hangs",

  open: { phone: "Settings → Your mailboxes" },
  covers: ["phone.my-mailbox.loading"],
  settle: "idle",
  as: "teammate",
  rules: [held("kin.connections.mine")],
} satisfies SimScenario;
