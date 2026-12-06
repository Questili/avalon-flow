import { answer, settings, tap } from "./fixtures.ts";
import { mailFixture, mailRulePhone, mailRulesPage, openRule } from "./mail-fixtures.ts";

export default settings({
  name: "mail-rule-limit-form",
  title: "Mail rule: change monthly limit form",
  page: mailRulesPage,
  covers: ["web.mail-rules.many-actions-setlimit-limit-null"],
  setup: mailFixture({ extra: [answer("kin.mailRules.history", { entries: [] })] }),
  steps: [openRule, tap("Change limit")],
  phone: mailRulePhone,
  text: "Runs a month, at most",
});
