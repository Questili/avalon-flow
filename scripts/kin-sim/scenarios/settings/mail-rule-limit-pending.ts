import { answer, held, settings, tap, type } from "./fixtures.ts";
import { mailFixture, mailRulePhone, mailRulesPage, openRule } from "./mail-fixtures.ts";

export default settings({
  name: "mail-rule-limit-pending",
  title: "Mail rule: saving a new monthly limit is pending",
  page: mailRulesPage,
  covers: ["web.mail-rules.pending-4", "web.mail-rules.pending-5", "web.mail-rules.pending-6"],
  setup: mailFixture({
    extra: [held("kin.mailRules.setLimit"), answer("kin.mailRules.history", { entries: [] })],
  }),
  steps: [openRule, tap("Change limit"), type("Runs a month, at most", "40"), tap("Save")],
  phone: mailRulePhone,
  text: "Saving",
});
