import { held, settings, skeleton } from "./fixtures.ts";
import { mailFixture, mailRulePhone, mailRulesPage, openRule } from "./mail-fixtures.ts";

export default settings({
  name: "mail-rule-history-loading",
  title: "Mail rule: waiting for history",
  page: mailRulesPage,
  covers: ["web.mail-rules.variant-history-tag-initial"],
  setup: mailFixture({ extra: [held("kin.mailRules.history")] }),
  steps: [openRule, skeleton("Runs in the last 30 days")],
  phone: mailRulePhone,
});
