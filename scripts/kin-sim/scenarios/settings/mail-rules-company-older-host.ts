import { scroll, settings } from "./fixtures.ts";
import { openCompanyMail } from "./connection-fixtures.ts";

export default settings({
  name: "mail-rules-company-older-host",
  title: "Company mailbox: an older host has no Rules section",
  page: "connections",
  covers: ["web.mail-rules.variant-block-tag-absent"],
  rules: [
    {
      id: "older-settings-company-mail-rules",
      match: { method: "kin.mailRules.list" },
      action: { kind: "defect", message: "Unknown request tag: kin.mailRules.list" },
    },
  ],
  steps: [openCompanyMail, scroll('css=section[aria-label="Account"] h3')],
});
