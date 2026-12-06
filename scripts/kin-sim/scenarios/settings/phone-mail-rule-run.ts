import { mailFixture, mailRulePhone } from "./mail-fixtures.ts";
import { phoneSettings } from "./phone-fixtures.ts";

export default phoneSettings(
  "mail-rule-run",
  "Phone: confirm before running a mail rule now",
  `${mailRulePhone} → Run now`,
  ["phone.mail-rule.run-confirm"],
  { as: "owner", setup: mailFixture() },
);
