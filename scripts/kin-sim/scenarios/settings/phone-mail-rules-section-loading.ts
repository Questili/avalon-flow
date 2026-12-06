import { held } from "./fixtures.ts";
import { legacyCompanyMailbox, phoneSettings } from "./phone-fixtures.ts";

export default phoneSettings(
  "mail-rules-section-loading",
  "Phone: company mailbox rules have not arrived",
  `${legacyCompanyMailbox} → Rules`,
  ["phone.mail-rules.section.loading"],
  { as: "owner", rules: [held("kin.mailRules.list")] },
);
