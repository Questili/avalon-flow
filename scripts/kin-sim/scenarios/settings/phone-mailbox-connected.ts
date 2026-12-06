import type { SimScenario } from "../../types.ts";
import { mailboxFixture } from "./connection-fixtures.ts";

export default {
  id: "settings.phone-mailbox-connected",
  title: "Phone: an own mailbox is connected",
  as: "owner",
  open: { phone: "Settings → Your mailboxes" },
  covers: ["phone.my-mailbox.connected"],
  settle: "idle",
  setup: mailboxFixture("active"),
} satisfies SimScenario;
