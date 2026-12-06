import { answer, settings, tap } from "./fixtures.ts";
import { mailFixture, mailRulePhone, mailRulesPage, openRule } from "./mail-fixtures.ts";

export default settings({
  name: "mail-rule-choose-lead",
  title: "Mail rule: choose a replacement lead before resuming",
  page: mailRulesPage,
  covers: ["web.mail-rules.many-mustchoose-active-length-0", "web.mail-rules.popover"],
  setup: mailFixture({
    state: "paused",
    missingLead: true,
    extra: [answer("kin.mailRules.history", { entries: [] })],
  }),
  steps: [tap("Paused · 1"), openRule, tap("Resume"), tap("Lead")],
  phone: `${mailRulePhone} → Resume → Choose a lead`,
  text: "Finance",
});
