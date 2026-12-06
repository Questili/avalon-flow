import type { SimScenario } from "../../types.ts";

import { mailboxFixture } from "./connection-fixtures.ts";

export default {
  id: "settings.phone-mailbox-move",
  title: "Phone: owner can move their mailbox to the company",
  as: "owner",
  open: { phone: "Settings → Your mailboxes → Make this the company's mailbox" },
  covers: ["phone.my-mailbox.can-move", "phone.my-mailbox.confirm"],
  settle: { text: "Make this the company's mailbox?" },
  setup: mailboxFixture("active"),
} satisfies SimScenario;
