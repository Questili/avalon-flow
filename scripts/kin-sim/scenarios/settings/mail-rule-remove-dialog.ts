import { answer, settings, tap } from "./fixtures.ts";
import { mailFixture, mailRulePhone, mailRulesPage, openRule } from "./mail-fixtures.ts";

export default settings({
  name: "mail-rule-remove-dialog",
  title: "Mail rule: removal confirmation",
  page: mailRulesPage,
  covers: ["web.mail-rules.variant-actions-remove-2"],
  setup: mailFixture({ extra: [answer("kin.mailRules.history", { entries: [] })] }),
  steps: [openRule, tap("Remove")],
  phone: `${mailRulePhone} → Remove`,
  text: "Remove this mail rule?",
});
