import { failed, settings } from "./fixtures.ts";
import { mailFixture, mailRulePhone, mailRulesPage, openRule } from "./mail-fixtures.ts";

export default settings({
  name: "mail-rule-history-failed",
  title: "Mail rule: history could not load",
  page: mailRulesPage,
  covers: ["web.mail-rules.failed-history-tag-failure", "phone.mail-rule.ready"],
  setup: mailFixture({ extra: [failed("kin.mailRules.history")] }),
  steps: [openRule],
  phone: mailRulePhone,
  text: "Couldn't load its runs. Avalon Flow isn't answering right now. Try again in a moment.",
});
