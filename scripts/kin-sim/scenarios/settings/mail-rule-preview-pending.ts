import { answer, held, settings, tap } from "./fixtures.ts";
import { mailFixture, mailRulePhone, mailRulesPage, openRule } from "./mail-fixtures.ts";

export default settings({
  name: "mail-rule-preview-pending",
  title: "Mail rule: preview is checking recent mail",
  page: mailRulesPage,
  covers: [
    "web.mail-rules.pending-8",
    "web.mail-rules.loading-preview-tag-busy",
    "phone.mail-rule.preview-loading",
  ],
  setup: mailFixture({
    extra: [held("kin.mailRules.preview"), answer("kin.mailRules.history", { entries: [] })],
  }),
  steps: [openRule, tap("Preview")],
  phone: `${mailRulePhone} → Preview`,
  text: "Checking recent mail",
});
