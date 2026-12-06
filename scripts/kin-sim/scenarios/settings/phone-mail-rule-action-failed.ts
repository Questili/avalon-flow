import { mailFixture, mailRulePhone } from "./mail-fixtures.ts";
import { failed } from "./fixtures.ts";
import { phoneSettings } from "./phone-fixtures.ts";

export default phoneSettings(
  "mail-rule-action-failed",
  "Phone: mail rule pause failed",
  `${mailRulePhone} → Pause → Confirm`,
  ["phone.mail-rule.problem"],
  { as: "owner", setup: mailFixture({ extra: [failed("kin.mailRules.pause")] }) },
);
