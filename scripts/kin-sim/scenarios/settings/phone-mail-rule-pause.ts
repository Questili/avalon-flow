import { mailFixture, mailRulePhone } from "./mail-fixtures.ts";
import { phoneSettings } from "./phone-fixtures.ts";

export default phoneSettings(
  "mail-rule-pause",
  "Phone: confirm before pausing a mail rule",
  `${mailRulePhone} → Pause`,
  ["phone.mail-rule.pause-confirm"],
  { as: "owner", setup: mailFixture() },
);
