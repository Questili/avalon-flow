import type { SimScenario } from "../../types.ts";

import { mailFixture, mailRulePhone } from "./mail-fixtures.ts";

export default {
  id: "settings.phone-mail-rule-remove",
  title: "Phone: confirm removing the rule",
  as: "owner",

  covers: [],
  settle: { text: "Remove this mail rule?" },
  setup: mailFixture(),
  open: { phone: `${mailRulePhone} → Remove` },
} satisfies SimScenario;
