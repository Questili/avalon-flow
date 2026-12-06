import type { SimScenario } from "../../types.ts";

import { mailFixture, mailRulePhone } from "./mail-fixtures.ts";

export default {
  id: "settings.phone-mail-rule-resume",
  title: "Phone: confirm resuming the mail rule",
  as: "owner",

  covers: [],
  settle: { text: "Resume this mail rule?" },
  setup: mailFixture({ state: "paused" }),
  open: { phone: `${mailRulePhone} → Resume` },
} satisfies SimScenario;
