import { legacyCompanyMailbox, phoneSettings } from "./phone-fixtures.ts";

export default phoneSettings(
  "mail-rules-older-host",
  "Phone: an older mailbox host has no Rules section",
  legacyCompanyMailbox,
  ["phone.mail-rules.older-host.absent"],
  {
    as: "owner",
    rules: [
      {
        id: "older-settings-mail-rules",
        match: { method: "kin.mailRules.list" },
        action: { kind: "defect", message: "Unknown request tag: kin.mailRules.list" },
      },
    ],
  },
);
